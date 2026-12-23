// oxlint-disable effecttsgo/node-builtin-import -- a linear build pipeline of external tools.
// T3 Extend: build, verify, export, or upload an iOS TestFlight release from apps/mobile.
//
// Signing modes:
//   1. Manual signing (`--profiles-dir` / `T3EXTEND_IOS_PROFILES_DIR`): installs the provided
//      App Store Connect `.mobileprovision` files for the main app and both extensions, signs with
//      `Apple Distribution`, and needs no Apple Developer portal login during CI archive/export.
//   2. Automatic signing (default): uses Xcode's signed-in Apple account locally, or an App Store
//      Connect API key when `T3EXTEND_ASC_KEY_FILE` / `T3EXTEND_ASC_KEY_ID` /
//      `T3EXTEND_ASC_ISSUER_ID` are set.
// See .github/workflows/fork-release.yml and FORK.md "打包与签名".
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import { FORK } from "@t3tools/shared/forkIdentity";
import * as HostProcess from "@t3tools/shared/HostProcess";

const log = (message: string): void => {
  process.stdout.write(`${message}\n`);
};

const repoRoot = NodePath.resolve(import.meta.dirname, "..");
const mobileRoot = NodePath.join(repoRoot, "apps/mobile");
const iosRoot = NodePath.join(mobileRoot, "ios");
const SCHEME = "T3Extend";
const TEAM_ID_PATTERN = /^[A-Z0-9]{10}$/u;
const IOS_VERSION_PATTERN = /^\d+\.\d+\.\d+$/u;
const BUILD_NUMBER_PATTERN = /^\d+$/u;
const REQUIRED_BUNDLE_IDS = [FORK.appId, `${FORK.appId}.widgets`, `${FORK.appId}.sharing`] as const;

interface ProvisioningProfileInfo {
  readonly bundleId: string;
  readonly name: string;
  readonly uuid: string;
  readonly filePath: string;
}

const { values: flags } = NodeUtil.parseArgs({
  options: {
    "team-id": { type: "string", default: process.env.T3EXTEND_IOS_TEAM_ID ?? "" },
    version: { type: "string", default: process.env.T3CODE_MOBILE_VERSION ?? "" },
    "build-number": { type: "string", default: process.env.T3EXTEND_IOS_BUILD_NUMBER ?? "" },
    "profiles-dir": { type: "string", default: process.env.T3EXTEND_IOS_PROFILES_DIR ?? "" },
    "output-dir": { type: "string", default: "release/fork-ios" },
    "archive-only": { type: "boolean", default: false },
    "export-only": { type: "boolean", default: false },
    upload: { type: "boolean", default: false },
    "skip-prebuild": { type: "boolean", default: false },
    "save-archive": { type: "boolean", default: false },
  },
});

const teamId = flags["team-id"].trim();
const version = flags.version.trim();
const buildNumber = flags["build-number"].trim();
const profilesDir = flags["profiles-dir"].trim();
const outputDir = NodePath.resolve(repoRoot, flags["output-dir"]);

function run(
  command: string,
  args: ReadonlyArray<string>,
  options: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
): void {
  log(`$ ${command} ${args.join(" ")}`);
  const result = NodeChildProcess.spawnSync(command, args, {
    cwd: options.cwd ?? repoRoot,
    env: options.env ?? process.env,
    stdio: "inherit",
  });
  if (result.status !== 0) {
    throw new Error(`${command} exited with ${String(result.status ?? result.signal)}`);
  }
}

function capture(
  command: string,
  args: ReadonlyArray<string>,
  options: { input?: string } = {},
): string {
  const result = NodeChildProcess.spawnSync(command, args, {
    encoding: "utf8",
    input: options.input,
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.slice(0, 2).join(" ")} failed:\n${result.stderr}`);
  }
  return result.stdout;
}

function resolveAscAuthArgs(): ReadonlyArray<string> {
  const keyFile = process.env.T3EXTEND_ASC_KEY_FILE?.trim() ?? "";
  const keyId = process.env.T3EXTEND_ASC_KEY_ID?.trim() ?? "";
  const issuerId = process.env.T3EXTEND_ASC_ISSUER_ID?.trim() ?? "";
  const present = [keyFile, keyId, issuerId].filter(Boolean).length;
  if (present === 0) return [];
  if (present !== 3) {
    throw new Error(
      "T3EXTEND_ASC_KEY_FILE, T3EXTEND_ASC_KEY_ID, and T3EXTEND_ASC_ISSUER_ID must either all be set or all be unset.",
    );
  }
  const resolvedKeyFile = NodePath.resolve(keyFile);
  if (!NodeFS.existsSync(resolvedKeyFile)) {
    throw new Error(`T3EXTEND_ASC_KEY_FILE does not exist: ${resolvedKeyFile}`);
  }
  return [
    "-authenticationKeyPath",
    resolvedKeyFile,
    "-authenticationKeyID",
    keyId,
    "-authenticationKeyIssuerID",
    issuerId,
  ];
}

function readPlistJson(plistPath: string): Record<string, unknown> {
  return JSON.parse(capture("plutil", ["-convert", "json", "-o", "-", plistPath])) as Record<
    string,
    unknown
  >;
}

function parseProvisioningProfile(
  filePath: string,
  expectedTeamId: string,
): ProvisioningProfileInfo {
  const cmsXml = capture("security", ["cms", "-D", "-i", filePath]);
  const extract = (keyPath: string): string =>
    capture("plutil", ["-extract", keyPath, "raw", "-"], { input: cmsXml }).trim();
  const name = extract("Name");
  const uuid = extract("UUID");
  const appId = extract("Entitlements.application-identifier");
  const prefix = `${expectedTeamId}.`;
  if (!name || !uuid || !appId.startsWith(prefix)) {
    throw new Error(
      `Provisioning profile ${filePath} is invalid or does not belong to team ${expectedTeamId} (got '${appId}').`,
    );
  }
  return {
    bundleId: appId.slice(prefix.length),
    name,
    uuid,
    filePath,
  };
}

function installManualProfiles(
  dir: string,
  expectedTeamId: string,
): ReadonlyMap<string, ProvisioningProfileInfo> {
  const resolvedDir = NodePath.resolve(dir);
  if (!NodeFS.existsSync(resolvedDir)) {
    throw new Error(`Provisioning profiles directory does not exist: ${resolvedDir}`);
  }
  const files = NodeFS.readdirSync(resolvedDir)
    .filter((entry) => entry.endsWith(".mobileprovision"))
    .map((entry) => NodePath.join(resolvedDir, entry));
  if (files.length === 0) {
    throw new Error(`No .mobileprovision files found in ${resolvedDir}.`);
  }

  // Xcode 16+ reads UserData/Provisioning Profiles while older tooling reads MobileDevice.
  const installDirs = [
    NodePath.join(NodeOS.homedir(), "Library/MobileDevice/Provisioning Profiles"),
    NodePath.join(NodeOS.homedir(), "Library/Developer/Xcode/UserData/Provisioning Profiles"),
  ];
  for (const targetDir of installDirs) {
    NodeFS.mkdirSync(targetDir, { recursive: true });
  }

  const profiles = new Map<string, ProvisioningProfileInfo>();
  for (const filePath of files) {
    const info = parseProvisioningProfile(filePath, expectedTeamId);
    profiles.set(info.bundleId, info);
    for (const targetDir of installDirs) {
      NodeFS.copyFileSync(filePath, NodePath.join(targetDir, `${info.uuid}.mobileprovision`));
    }
    log(`Installed profile "${info.name}" (${info.uuid}) for ${info.bundleId}.`);
  }

  for (const requiredBundleId of REQUIRED_BUNDLE_IDS) {
    if (!profiles.has(requiredBundleId)) {
      throw new Error(
        `Missing .mobileprovision for ${requiredBundleId} in ${resolvedDir} (found: ${[...profiles.keys()].join(", ")}).`,
      );
    }
  }
  return profiles;
}

function setPbxSetting(block: string, key: string, value: string): string {
  const escapedKey = key.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const pattern = new RegExp(`^(\\t+)(?:"?${escapedKey}"?)\\s*=\\s*[^;]*;$`, "gmu");
  const formattedKey = /[^A-Za-z0-9_]/u.test(key) ? `"${key}"` : key;
  if (pattern.test(block)) {
    return block.replace(pattern, `$1${formattedKey} = ${value};`);
  }
  return block.replace(
    "buildSettings = {\n",
    `buildSettings = {\n\t\t\t\t${formattedKey} = ${value};\n`,
  );
}

/**
 * expo-sharing creates its extension target with automatic signing but no DEVELOPMENT_TEAM, which
 * makes headless xcodebuild fail on App Groups provisioning. In manual profile mode, configure all
 * three targets under FORK.appId for Apple Distribution with their explicit provisioning profiles;
 * in automatic mode, ensure every target declares DEVELOPMENT_TEAM and automatic signing.
 */
function ensureTargetSigningSettings(
  pbxprojPath: string,
  expectedTeamId: string,
  manualProfiles: ReadonlyMap<string, ProvisioningProfileInfo> | undefined,
): void {
  const source = NodeFS.readFileSync(pbxprojPath, "utf8");
  const bundlePrefix = FORK.appId.replaceAll(".", "\\.");
  const targetBundlePattern = new RegExp(
    `PRODUCT_BUNDLE_IDENTIFIER = "?(${bundlePrefix}(?:\\.[A-Za-z0-9-]+)?)"?;`,
    "u",
  );
  let matchedConfigs = 0;
  let patchedConfigs = 0;
  const updated = source.replace(/buildSettings = \{[\s\S]*?\n\t\t\t\};/gu, (block) => {
    const match = targetBundlePattern.exec(block);
    if (!match) return block;
    matchedConfigs += 1;
    const bundleId = match[1]!;
    let next = setPbxSetting(block, "DEVELOPMENT_TEAM", expectedTeamId);
    if (manualProfiles !== undefined) {
      const profile = manualProfiles.get(bundleId);
      if (profile === undefined) {
        throw new Error(`No provisioning profile provided for target bundle id '${bundleId}'.`);
      }
      next = setPbxSetting(next, "CODE_SIGN_STYLE", "Manual");
      next = setPbxSetting(next, "CODE_SIGN_IDENTITY", '"Apple Distribution"');
      next = setPbxSetting(next, "CODE_SIGN_IDENTITY[sdk=iphoneos*]", '"Apple Distribution"');
      next = setPbxSetting(next, "PROVISIONING_PROFILE_SPECIFIER", `"${profile.name}"`);
    } else {
      next = setPbxSetting(next, "CODE_SIGN_STYLE", "Automatic");
    }
    if (next !== block) patchedConfigs += 1;
    return next;
  });
  if (matchedConfigs === 0) {
    throw new Error(`Prebuild did not produce PRODUCT_BUNDLE_IDENTIFIER for ${FORK.appId}.`);
  }
  if (updated !== source) {
    NodeFS.writeFileSync(pbxprojPath, updated);
    log(
      `Configured ${manualProfiles ? "manual Apple Distribution" : "automatic"} signing (team ${expectedTeamId}) on ${String(patchedConfigs)} Xcode build configuration(s).`,
    );
  }
}

function verifyArchive(archivePath: string): {
  readonly appVersion: string;
  readonly appBuildNumber: string;
} {
  const appDir = NodePath.join(archivePath, "Products/Applications", `${SCHEME}.app`);
  const expectedTargets = [
    { label: "main app", plist: NodePath.join(appDir, "Info.plist"), bundleId: FORK.appId },
    {
      label: "widgets extension",
      plist: NodePath.join(appDir, "PlugIns/ExpoWidgetsTarget.appex/Info.plist"),
      bundleId: `${FORK.appId}.widgets`,
    },
    {
      label: "sharing extension",
      plist: NodePath.join(appDir, "PlugIns/expo-sharing-extension.appex/Info.plist"),
      bundleId: `${FORK.appId}.sharing`,
    },
  ] as const;

  let appVersion = "";
  let appBuildNumber = "";
  for (const target of expectedTargets) {
    if (!NodeFS.existsSync(target.plist)) {
      throw new Error(`Archive is missing ${target.label}: ${target.plist}`);
    }
    const info = readPlistJson(target.plist);
    const actualBundleId = String(info.CFBundleIdentifier ?? "");
    const actualVersion = String(info.CFBundleShortVersionString ?? "");
    const actualBuild = String(info.CFBundleVersion ?? "");
    if (actualBundleId !== target.bundleId) {
      throw new Error(
        `${target.label} CFBundleIdentifier is '${actualBundleId}', expected '${target.bundleId}'.`,
      );
    }
    if (!IOS_VERSION_PATTERN.test(actualVersion)) {
      throw new Error(
        `${target.label} CFBundleShortVersionString '${actualVersion}' is not a valid Apple X.Y.Z version.`,
      );
    }
    if (!BUILD_NUMBER_PATTERN.test(actualBuild)) {
      throw new Error(
        `${target.label} CFBundleVersion '${actualBuild}' is not a positive integer string.`,
      );
    }
    if (appVersion === "") {
      appVersion = actualVersion;
      appBuildNumber = actualBuild;
    } else if (actualVersion !== appVersion || actualBuild !== appBuildNumber) {
      throw new Error(
        `${target.label} version ${actualVersion} (${actualBuild}) does not match main app ${appVersion} (${appBuildNumber}).`,
      );
    }
  }
  if (version && appVersion !== version) {
    throw new Error(
      `Archive CFBundleShortVersionString is '${appVersion}', expected '${version}'.`,
    );
  }
  if (buildNumber && appBuildNumber !== buildNumber) {
    throw new Error(`Archive CFBundleVersion is '${appBuildNumber}', expected '${buildNumber}'.`);
  }
  log(
    `Verified archive: ${FORK.appId} (+ .widgets, + .sharing) version ${appVersion} (${appBuildNumber}).`,
  );
  return { appVersion, appBuildNumber };
}

function xmlEscape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function writeExportOptionsPlist(
  plistPath: string,
  destination: "export" | "upload",
  manualProfiles: ReadonlyMap<string, ProvisioningProfileInfo> | undefined,
): void {
  const signingEntries =
    manualProfiles !== undefined
      ? `  <key>provisioningProfiles</key>
  <dict>
${REQUIRED_BUNDLE_IDS.map((bundleId) => {
  const profile = manualProfiles.get(bundleId)!;
  return `    <key>${xmlEscape(bundleId)}</key>\n    <string>${xmlEscape(profile.name)}</string>`;
}).join("\n")}
  </dict>
  <key>signingCertificate</key>
  <string>Apple Distribution</string>
  <key>signingStyle</key>
  <string>manual</string>`
      : `  <key>signingStyle</key>
  <string>automatic</string>`;

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>destination</key>
  <string>${destination}</string>
  <key>manageAppVersionAndBuildNumber</key>
  <false/>
  <key>method</key>
  <string>app-store-connect</string>
${signingEntries}
  <key>stripSwiftSymbols</key>
  <true/>
  <key>teamID</key>
  <string>${xmlEscape(teamId)}</string>
  <key>uploadSymbols</key>
  <true/>
</dict>
</plist>
`;
  NodeFS.writeFileSync(plistPath, xml);
}

function saveArchiveForOrganizer(
  archivePath: string,
  appVersion: string,
  appBuildNumber: string,
): string {
  const today = capture("date", ["+%Y-%m-%d"]).trim();
  const archivesDayDir = NodePath.join(NodeOS.homedir(), "Library/Developer/Xcode/Archives", today);
  NodeFS.mkdirSync(archivesDayDir, { recursive: true });
  const destination = NodePath.join(
    archivesDayDir,
    `${FORK.appBaseName} ${appVersion} (${appBuildNumber}).xcarchive`,
  );
  NodeFS.rmSync(destination, { recursive: true, force: true });
  NodeFS.cpSync(archivePath, destination, { recursive: true, verbatimSymlinks: true });
  log(`Saved Organizer archive: ${destination}`);
  return destination;
}

function main(): void {
  if (HostProcess.Platform.defaultValue() !== "darwin") {
    throw new Error("iOS release builds require macOS with Xcode.");
  }
  if (!TEAM_ID_PATTERN.test(teamId)) {
    throw new Error(
      "T3EXTEND_IOS_TEAM_ID (or --team-id) must be your 10-character Apple Team ID (e.g. A1B2C3D4E5).",
    );
  }
  if (version && !IOS_VERSION_PATTERN.test(version)) {
    throw new Error(`--version '${version}' must be numeric X.Y.Z for App Store Connect.`);
  }
  if (buildNumber && !BUILD_NUMBER_PATTERN.test(buildNumber)) {
    throw new Error(`--build-number '${buildNumber}' must be digits only.`);
  }
  const modeCount = [flags["archive-only"], flags["export-only"], flags.upload].filter(
    Boolean,
  ).length;
  if (modeCount > 1) {
    throw new Error("Choose at most one of --archive-only, --export-only, or --upload.");
  }
  const authArgs = resolveAscAuthArgs();
  const manualProfiles = profilesDir ? installManualProfiles(profilesDir, teamId) : undefined;
  const provisioningFlags = manualProfiles ? [] : ["-allowProvisioningUpdates", ...authArgs];

  const buildEnv: NodeJS.ProcessEnv = {
    ...process.env,
    APP_VARIANT: "production",
    CI: "1",
    EXPO_NO_GIT_STATUS: "1",
    NODE_OPTIONS: process.env.NODE_OPTIONS || "--max-old-space-size=4096",
    T3_NATIVE_CLIENT_CACHE: "off",
    T3EXTEND_IOS_TEAM_ID: teamId,
  };
  // Never append `-A.B` to iOS CFBundleShortVersionString; Apple requires numeric X.Y.Z.
  // Also drop empty values from CI env so app.config.ts falls back cleanly via `??`.
  delete buildEnv.T3EXTEND_RELEASE_FORK;
  if (version) buildEnv.T3CODE_MOBILE_VERSION = version;
  else delete buildEnv.T3CODE_MOBILE_VERSION;
  if (buildNumber) buildEnv.T3EXTEND_IOS_BUILD_NUMBER = buildNumber;
  else delete buildEnv.T3EXTEND_IOS_BUILD_NUMBER;

  if (!flags["skip-prebuild"]) {
    const tracked = capture("git", ["-C", repoRoot, "ls-files", "apps/mobile/ios"]);
    if (tracked.trim()) {
      throw new Error("apps/mobile/ios has tracked files; prebuild would clobber them.");
    }
    run("vp", ["exec", "expo", "prebuild", "--clean", "--platform", "ios"], {
      cwd: mobileRoot,
      env: buildEnv,
    });
  } else if (!NodeFS.existsSync(NodePath.join(iosRoot, `${SCHEME}.xcworkspace`))) {
    throw new Error(`--skip-prebuild set, but ${iosRoot}/${SCHEME}.xcworkspace does not exist.`);
  }

  ensureTargetSigningSettings(
    NodePath.join(iosRoot, `${SCHEME}.xcodeproj/project.pbxproj`),
    teamId,
    manualProfiles,
  );

  NodeFS.mkdirSync(outputDir, { recursive: true });
  const archivePath = NodePath.join(outputDir, `${SCHEME}.xcarchive`);
  const derivedDataPath = NodePath.join(outputDir, "derived-data");
  NodeFS.rmSync(archivePath, { recursive: true, force: true });

  run(
    "xcodebuild",
    [
      "-workspace",
      `${SCHEME}.xcworkspace`,
      "-scheme",
      SCHEME,
      "-configuration",
      "Release",
      "-destination",
      "generic/platform=iOS",
      "-archivePath",
      archivePath,
      "-derivedDataPath",
      derivedDataPath,
      ...provisioningFlags,
      `DEVELOPMENT_TEAM=${teamId}`,
      "archive",
    ],
    { cwd: iosRoot, env: buildEnv },
  );

  const { appVersion, appBuildNumber } = verifyArchive(archivePath);
  if (flags["save-archive"]) {
    saveArchiveForOrganizer(archivePath, appVersion, appBuildNumber);
  }
  if (flags["archive-only"]) {
    log(`\nArchive: ${archivePath}`);
    return;
  }

  const exportDir = NodePath.join(outputDir, "export");
  NodeFS.rmSync(exportDir, { recursive: true, force: true });
  NodeFS.mkdirSync(exportDir, { recursive: true });
  const exportOptionsPath = NodePath.join(outputDir, "ExportOptions.plist");
  const destination = flags.upload ? "upload" : "export";
  writeExportOptionsPlist(exportOptionsPath, destination, manualProfiles);

  run(
    "xcodebuild",
    [
      "-exportArchive",
      "-archivePath",
      archivePath,
      "-exportOptionsPlist",
      exportOptionsPath,
      "-exportPath",
      exportDir,
      ...provisioningFlags,
    ],
    { cwd: iosRoot, env: buildEnv },
  );

  if (flags.upload) {
    log(`\nUploaded ${FORK.appBaseName} ${appVersion} (${appBuildNumber}) to TestFlight.`);
    return;
  }

  const ipaName = NodeFS.readdirSync(exportDir).find((entry) => entry.endsWith(".ipa"));
  if (!ipaName) {
    throw new Error(`xcodebuild -exportArchive produced no .ipa under ${exportDir}.`);
  }
  const builtIpa = NodePath.join(exportDir, ipaName);
  const finalIpa = NodePath.join(
    outputDir,
    `${FORK.appBaseName.replaceAll(" ", "-")}-${appVersion}-${appBuildNumber}.ipa`,
  );
  NodeFS.copyFileSync(builtIpa, finalIpa);
  const digest = NodeCrypto.createHash("sha256")
    .update(NodeFS.readFileSync(finalIpa))
    .digest("hex");
  NodeFS.writeFileSync(`${finalIpa}.sha256`, `${digest}  ${NodePath.basename(finalIpa)}\n`);
  log(`\nIPA: ${finalIpa}\nsha256: ${digest}`);
}

main();

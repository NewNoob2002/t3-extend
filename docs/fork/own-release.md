# 发布自己的版本

本仓库（`NewNoob2002/t3-extend`）是 `SimpleEve/t3-extend` 的 fork，用 `.github/workflows/own-release.yml` 发布 Linux x64 的 AppImage、deb、rpm、`t3x` 命令行，macOS x64（Intel）的 DMG，以及 Android arm64 的 APK。SimpleEve 的 `fork-release.yml` 保持原样：它的每个 job 只在他的仓库里运行，不改它，同步时就不会冲突。

## 和两个上游的边界

- `upstream` 是官方 `pingdotgg/t3code`，`simpleeve` 是 `SimpleEve/t3-extend`。平时只合并 `simpleeve/main`：它已经解决了和官方的冲突。直接合并官方，以后再合并 SimpleEve 时同样的冲突要再解一遍。
- 身份只改 `packages/shared/src/forkIdentity.ts`。`releaseRepository` 决定 `t3x update` 和界面里的发布链接指向哪里，合并时保留本仓库的值；`own-release.yml` 会检查它，不一致就不构建。
- `appId`、`~/.t3extend`、`t3x` 沿用 SimpleEve 的值，所以本仓库的构建和他的构建是同一个应用，不能同时安装，但数据可以直接沿用。和官方 T3 Code 可以同时安装。

## 只需做一次

1. 在仓库的 Actions 页面启用 workflow（GitHub 默认关闭 fork 的 Actions）。
2. 停用上游的 workflow，只留 `own-release.yml`。上游的 CI 使用付费 runner，在这里只会排队：

   ```sh
   gh workflow list -R NewNoob2002/t3-extend --limit 100 --json path,id \
     --jq '.[] | select(.path != ".github/workflows/own-release.yml") | .id' |
     xargs -n1 gh workflow disable -R NewNoob2002/t3-extend
   ```

   同步后如果上游新增了 workflow，再运行一次。

## 同步

```sh
# 主 checkout
git switch main && git pull
git fetch simpleeve && git merge simpleeve/main
vp i && vp run fork:guard && vp run check:changed
git push origin main
```

`fork:guard` 会报出合并时混回来的官方身份。它不检查 `releaseRepository`，冲突时自己留意。

## 发版

版本号是 `<上游版本>-<主.次>`，规则见 [deploy/release.md](../../deploy/release.md)。本仓库的主版本从 `2` 开始，和 SimpleEve 的 `1.x` 区分开；之后只增不减。

1. 先测试：`gh workflow run own-release.yml -R NewNoob2002/t3-extend`。它生成草稿 release，不会推给用户，检查完删掉。
2. 写更新说明：`vp run fork:changelog --version 0.1.17-2.0`，补完中英文后提交到 `main`。
3. 推送标签：`git tag v0.1.17-2.0 && git push origin v0.1.17-2.0`。只推这一个标签，不要用 `git push --tags`。

macOS arm64、Windows 和 iOS 不在这条流程里。

## macOS 签名

`mac` 任务在 Intel runner（`macos-26-intel`）上构建，再从 DMG 装出来启动一次。不用 arm64 runner 交叉编译：它们排队久，等不到机器时 GitHub 会取消任务（"not acquired by Runner"）。遇到这种取消，用 `gh run rerun <run-id> --failed` 重跑。没有 Intel 版的 `t3x` 命令行：Node 单文件程序在 Intel Mac 上启动就崩溃。

- 身份是本仓库自己的自签名证书 `T3 Extend Code Signing`，没有苹果公证，首次打开要到"系统设置 → 隐私与安全性"里允许。
- 证书和密码：`~/Desktop/workspace/MyKey/T3-Extend/macos/` 的 `identity.p12` 和 `password.txt`。
- 证书的 SHA-1 写在 `own-release.yml` 的 `EXPECTED_MAC_CERT_SHA1`。换证书后，已安装的 Mac 应用不能再自动更新，所以 p12 和密码要离线备份。
- CI 用两个仓库 Secrets：`T3EXTEND_MAC_CERT_P12_BASE64` 和 `T3EXTEND_MAC_CERT_P12_PASSWORD`。
- p12 要用旧的 PBE-SHA1-3DES 加密导出，`security import` 读不了 OpenSSL 的默认格式。

## Android 签名

APK 用本仓库自己的密钥签名，和 SimpleEve 的 APK 不能互相覆盖安装。

- 密钥：`~/Desktop/workspace/MyKey/T3-Extend/android/android-release.jks`（alias `t3extend`）。不要放进 `~/.config/t3extend`，那是桌面应用的数据目录。
- 密码：同一目录的 `password.txt`。
- **两样都要离线备份。** 丢了任何一样，以后的 APK 都不能覆盖安装，用户只能卸载重装。
- CI 用两个仓库 Secrets：`T3EXTEND_ANDROID_KEYSTORE_BASE64` 和 `T3EXTEND_ANDROID_KEYSTORE_PASSWORD`。

本机构建（Android 的 `versionCode` 是 `主×1000+次`，要和版本号一致，否则下次装不上）：

```sh
export JAVA_HOME=/usr/lib/jvm/java-21-openjdk ANDROID_HOME=~/Android/Sdk T3_NATIVE_CLIENT_CACHE=off
keys=~/Desktop/workspace/MyKey/T3-Extend/android
export T3EXTEND_ANDROID_KEYSTORE=$keys/android-release.jks T3EXTEND_ANDROID_KEYSTORE_PASSWORD="$(cat $keys/password.txt)"
T3EXTEND_RELEASE_FORK=2.2 T3EXTEND_ANDROID_VERSION_CODE=2002 vp run fork:dist:android
```

需要的 SDK 组件：`platforms;android-37.0`、`platforms;android-36`、`build-tools;37.0.0`、`ndk;27.1.12297006`、`cmake;3.22.1`。产物在 `release/fork-android/`。

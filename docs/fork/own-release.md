# 发布自己的版本

本仓库（`NewNoob2002/t3-extend`）是 `SimpleEve/t3-extend` 的 fork，用 `.github/workflows/own-release.yml` 发布 Linux x64 的 AppImage、deb 和 `t3x` 命令行。SimpleEve 的 `fork-release.yml` 保持原样：它的每个 job 只在他的仓库里运行，不改它，同步时就不会冲突。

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

macOS、Windows、Android 和 iOS 不在这条流程里：它们需要各自的签名证书和密钥。

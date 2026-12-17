# test-dev

轻量 Git 工作流试点仓库。

## 流程

1. 每个任务先建 Issue，写清目标和验收标准。
2. 从 `main` 建功能分支，分支名使用 `feat/<issue>-<slug>` 或 `fix/<issue>-<slug>`。
3. 开发后运行测试，只提交草稿 PR，不直推 `main`。
4. CI 通过并经人工审核后，由仓库所有者合并。

## 本地测试

```bash
python -m unittest discover -s tests -v
```

## 极速蜗牛发布验收

完整一局的验收脚本、证据边界和电脑加真手机手动清单见
[发布分享链接与完整验收](docs/turbo-racing-league-release-acceptance.md)。
脚本地址由 `--base-url` 或 `TURBO_BASE_URL` 传入，真实地址不写进仓库。

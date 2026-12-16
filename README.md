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

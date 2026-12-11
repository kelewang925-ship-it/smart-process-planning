# Quiddity 影子适配器

使用 Quiddity 0.7.2，源码提交 `90e6de8495dfa133964d760f4755141647dfeac5`。CPython 3.11+。官方 wheel 自带 Rust 扩展和 CLI，Python 无运行时依赖。锁文件包含 Windows x64、Linux x86-64 和 Linux aarch64 wheel 摘要。

```sh
python -m pip download --only-binary=:all: --no-deps --require-hashes -r services/quiddity-adapter/requirements.lock -d wheelhouse
python -m venv quiddity-venv
# 在 quiddity-venv 中运行以下命令
python -m pip install --no-index --find-links=wheelhouse --only-binary=:all: --no-deps --require-hashes -r services/quiddity-adapter/requirements.lock
python -I services/quiddity-adapter/recognize.py --health
```

设置 CAD 服务进程的 `CAD_QUIDDITY_PYTHON` 为独立环境 Python 的绝对路径，默认关闭。用 `recognize.py <input.step> <sha256>` 独立运行时，通过 stdout 返回 JSON。请在本机授权目录运行批量验证并保存报告。

| 组件 | 版本与许可 |
| --- | --- |
| Quiddity Python wheel、Rust CLI 和识别器 | 0.7.2，Apache-2.0，官方 wheel 内有 LICENSE 和 NOTICE。 |
| Haecceity B-Rep 内核 | 0.7.2，Apache-2.0，编译进官方 wheel。 |
| Rust 编译依赖 | 固定提交的 Cargo.lock 列出 PyO3、serde、flate2、clap、i_overlay 等精确版本。当前使用原版 wheel，源码再分发前需复核依赖声明。 |

[发布文件及校验摘要](https://pypi.org/project/quiddity/0.7.2/) · [固定源码](https://github.com/pzfreo/quiddity/tree/v0.7.2) · [Cargo.lock](https://github.com/pzfreo/quiddity/blob/v0.7.2/Cargo.lock) · [NOTICE](https://github.com/pzfreo/quiddity/blob/v0.7.2/NOTICE)

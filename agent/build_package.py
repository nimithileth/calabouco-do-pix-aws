"""Monta o pacote do agente para o Amazon Bedrock AgentCore Runtime (direct code deployment).

Sem Docker: o `uv pip` baixa as dependências JÁ COMPILADAS para Linux ARM64 / CPython 3.12
(wheels manylinux aarch64) e grava tudo em agent/dist/ junto com o código. A stack CDK
(`cdk deploy ... -c agentcore=on`) zipa essa pasta, envia ao S3 e aponta o Runtime para ela.

Uso (em qualquer SO, com Python 3.10+):
    python -m pip install uv
    python agent/build_package.py
"""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

AQUI = Path(__file__).resolve().parent
DIST = AQUI / "dist"

# Mesmo alvo do AgentCore Runtime: PYTHON_3_12 em linux/arm64.
# Usa o `uv pip` (instalado com `pip install uv`): o `pip --platform` comum avalia os marcadores
# de ambiente da máquina local (ex.: `sys_platform == "win32"` do mcp puxa o pywin32 no Windows)
# e falha; o `uv --python-platform` avalia os marcadores do alvo Linux ARM64.
UV_ALVO = [
    "--python-platform", "aarch64-manylinux2014",
    "--python-version", "3.12",
    "--only-binary", ":all:",
]


def _uv() -> str:
    try:
        import uv  # type: ignore[import-not-found]
    except ImportError:
        sys.exit("uv não encontrado. Instale com: python -m pip install uv")
    return uv.find_uv_bin()


def main() -> int:
    if DIST.exists():
        shutil.rmtree(DIST)
    DIST.mkdir()

    cmd = [
        _uv(), "pip", "install", "--quiet",
        *UV_ALVO,
        "--target", str(DIST),
        "-r", str(AQUI / "requirements.txt"),
    ]
    print("uv:", " ".join(cmd[1:]))
    subprocess.run(cmd, check=True)

    # Código do agente (sem testes nem caches).
    shutil.copy2(AQUI / "main.py", DIST / "main.py")
    shutil.copytree(
        AQUI / "calabouco_agent", DIST / "calabouco_agent",
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
    )

    # Caches e metadados de bytecode não servem no Linux ARM64.
    for lixo in DIST.rglob("__pycache__"):
        shutil.rmtree(lixo, ignore_errors=True)

    tamanho = sum(f.stat().st_size for f in DIST.rglob("*") if f.is_file())
    print(f"Pacote pronto em {DIST} ({tamanho / 1_048_576:.1f} MB descompactado)")
    return 0


if __name__ == "__main__":
    sys.exit(main())

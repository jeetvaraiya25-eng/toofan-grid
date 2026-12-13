"""Run the unmodified API on a fresh synthetic database for development review.

Nothing here reads the private SMS demonstration database. The schema is built
from the frozen Alembic revisions in a private temporary directory, then the
frozen deterministic seed (`app.seed`) adds its labelled fictional scenario.
Every seeded message states that no SMS was received. The directory is deleted
when the process stops.
"""
import os
import sys
import tempfile
from pathlib import Path

backend = Path(__file__).resolve().parents[1] / "backend"
sys.path.insert(0, str(backend))
os.umask(0o077)
with tempfile.TemporaryDirectory(prefix="grid-synthetic-") as folder:
    target = Path(folder) / "synthetic.db"
    os.environ.update(DATABASE_URL="sqlite:///" + str(target), AI_PROVIDER="none", APP_ENV="test")
    from alembic import command
    from alembic.config import Config

    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    command.upgrade(config, "head")
    from app import seed

    seed.main()
    os.chdir(folder)
    import uvicorn

    uvicorn.run("app.main:app", host="127.0.0.1", port=int(sys.argv[1]), access_log=False)

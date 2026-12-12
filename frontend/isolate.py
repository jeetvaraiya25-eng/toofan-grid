"""Run the unmodified API on a private copy until the frontend exits."""
import os
import sqlite3
import tempfile
from pathlib import Path
import sys
import uvicorn

backend = Path(__file__).resolve().parents[1] / "backend"
sys.path.insert(0, str(backend))
os.umask(0o077)
with tempfile.TemporaryDirectory(prefix="grid-") as folder:
    target = Path(folder) / "review.db"
    source = sqlite3.connect((backend / "toofan_sms_demo.db").as_uri() + "?mode=ro", uri=True)
    copy = sqlite3.connect(target)
    source.backup(copy)
    source.close()
    copy.close()
    os.chdir(folder)
    os.environ.update(DATABASE_URL="sqlite:///" + str(target), AI_PROVIDER="none", APP_ENV="test")
    uvicorn.run("app.main:app", host="127.0.0.1", port=int(sys.argv[1]), access_log=False)

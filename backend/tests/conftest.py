import os

# app.database requires DATABASE_URL at import; creating the engine never connects,
# so a placeholder lets unit tests run without .env or a live database.
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://unit-test@127.0.0.1:1/unit_test")

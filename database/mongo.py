"""
SmartScan MongoDB Async Client Manager
Uses Motor (asynchronous driver for MongoDB) to maintain non-blocking I/O
compatible with FastAPI's event loop and real-time WebSocket traffic.
"""

import logging
from typing import Optional
from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorDatabase
from backend.config import settings

logger = logging.getLogger("smartscan.database")

# Standardized Collection Names
COLLECTION_FACULTY_USERS = "faculty_users"
COLLECTION_BROWSER_SESSIONS = "browser_sessions"
COLLECTION_PAIRING_TOKENS = "pairing_tokens"
COLLECTION_PORTAL_CONFIGS = "portal_configs"
COLLECTION_EXAM_SCHEMES = "examination_schemes"
COLLECTION_SCAN_RECORDS = "scan_records"
COLLECTION_AUDIT_LOGS = "audit_logs"


class MongoManager:
    client: Optional[AsyncIOMotorClient] = None
    db: Optional[AsyncIOMotorDatabase] = None


mongo_manager = MongoManager()


async def connect_to_mongo():
    """Initializes async connection pool to MongoDB and creates essential indexes."""
    logger.info(f"Connecting to MongoDB at: {settings.MONGODB_URL}")
    try:
        mongo_manager.client = AsyncIOMotorClient(
            settings.MONGODB_URL,
            serverSelectionTimeoutMS=2000,
            maxPoolSize=50,
            minPoolSize=10
        )
        mongo_manager.db = mongo_manager.client[settings.MONGODB_DB_NAME]

        # Verify initial connectivity with a quick ping command
        await mongo_manager.db.command("ping")
        logger.info(f"Successfully connected to MongoDB database: {settings.MONGODB_DB_NAME}")

        # Setup standard collection indexes
        await init_db_indexes()

    except Exception as e:
        logger.warning(
            f"MongoDB connection could not be established on startup ({e}). "
            "Server will operate in degraded mode until MongoDB is accessible."
        )


async def close_mongo_connection():
    """Closes the MongoDB connection pool cleanly during application shutdown."""
    if mongo_manager.client:
        logger.info("Closing MongoDB connection pool...")
        mongo_manager.client.close()
        logger.info("MongoDB connection closed.")


def get_database() -> AsyncIOMotorDatabase:
    """Returns the active MongoDB database instance."""
    if mongo_manager.db is None:
        raise RuntimeError("MongoDB is not initialized. Ensure connect_to_mongo() has executed.")
    return mongo_manager.db


async def ping_database() -> dict:
    """
    Diagnostic probe used by health endpoints to test MongoDB availability
    without crashing or hanging if the database is offline.
    """
    if mongo_manager.client is None or mongo_manager.db is None:
        return {"connected": False, "error": "Client not initialized"}

    try:
        await mongo_manager.db.command("ping")
        return {"connected": True, "database": settings.MONGODB_DB_NAME}
    except Exception as e:
        return {"connected": False, "error": str(e)}


async def init_db_indexes():
    """
    Creates foundational performance and TTL (Time-To-Live) indexes:
    - Auto-expiring pairing tokens (native MongoDB TTL index).
    - Quick lookup indexes on student register numbers and session IDs.
    """
    db = mongo_manager.db
    if db is None:
        return

    try:
        # TTL Index on Pairing Tokens: Automatically purge tokens after configured expiry minutes
        expire_seconds = settings.SESSION_PAIRING_EXPIRY_MINUTES * 60
        await db[COLLECTION_PAIRING_TOKENS].create_index(
            "created_at",
            expireAfterSeconds=expire_seconds,
            name="pairing_token_ttl_idx"
        )
        await db[COLLECTION_PAIRING_TOKENS].create_index(
            "session_id",
            unique=True,
            name="pairing_session_id_idx"
        )

        # Lookup Index on Scan Records
        await db[COLLECTION_SCAN_RECORDS].create_index(
            [("session_id", 1), ("student_reg_no", 1)],
            name="scan_session_regno_idx"
        )

        # Unique Index on Portal Configurations
        await db[COLLECTION_PORTAL_CONFIGS].create_index(
            "portal_id",
            unique=True,
            name="portal_config_id_idx"
        )

        logger.info("MongoDB indexes successfully verified.")
    except Exception as e:
        logger.error(f"Error initializing MongoDB indexes: {e}")

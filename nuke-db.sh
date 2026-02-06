#!/bin/bash
# Simple database reset - drops and recreates everything
# Usage: ./nuke-db.sh [database_name]

DB_NAME=kontor-indexer
DB_USER=mpm

echo "💣 Nuking database: $DB_NAME"

# Kill all connections to the database
echo "🔪 Terminating all connections..."
psql -U $DB_USER -d postgres -c "
  SELECT pg_terminate_backend(pg_stat_activity.pid)
  FROM pg_stat_activity
  WHERE pg_stat_activity.datname = '$DB_NAME'
    AND pid <> pg_backend_pid();
"

# Drop and recreate
echo "🗑️  Dropping database..."
dropdb -U $DB_USER --if-exists $DB_NAME

echo "🏗️  Creating fresh database..."
createdb -U $DB_USER $DB_NAME

echo "✅ Database recreated: $DB_NAME"
echo "🚀 Your migrations will run automatically on next start"

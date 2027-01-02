-- Runs once, when the database volume is created (see docker-compose.prod.yml).
-- The app gets a role of its own that owns its database and has no other rights. Tables and
-- extensions are left to the migrations.
\getenv password APP_PASSWORD
CREATE ROLE unsealed_crm LOGIN PASSWORD :'password';
CREATE DATABASE unsealed_crm OWNER unsealed_crm;

-- Runs once, as the superuser, when the database volume is created (see docker-compose.prod.yml).
-- The app gets a role of its own that owns its database and has no other rights, so a hole in the
-- app cannot reach the server itself. Tables are left to the migrations.
\getenv password APP_PASSWORD
CREATE ROLE unsealed_crm LOGIN PASSWORD :'password';
CREATE DATABASE unsealed_crm OWNER unsealed_crm;
\connect unsealed_crm
-- The only extension of the migrations that an ordinary role may not create. They skip it when it
-- is there.
CREATE EXTENSION vector;

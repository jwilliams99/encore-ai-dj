-- Only used on first initialisation of the private fixture database.
\getenv secret WORKER_PASSWORD
\getenv admin POSTGRES_PASSWORD
SELECT length(:'secret') >= 32 AND :'secret' <> :'admin' AS valid \gset
\if :valid
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON DATABASE mi_fixture FROM PUBLIC;
CREATE ROLE mi_runner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD :'secret';
GRANT CONNECT ON DATABASE mi_fixture TO mi_runner;
\else
DO $$ BEGIN RAISE EXCEPTION 'Use distinct random secrets for the worker and operator'; END $$;
\endif

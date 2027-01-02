-- Only used on first initialisation of the private fixture cluster.
\getenv secret WORKER_PASSWORD
\getenv operator WORKER_OPERATOR_PASSWORD
\getenv admin POSTGRES_PASSWORD
SELECT least(length(:'secret'), length(:'operator'), length(:'admin')) >= 32
  AND :'secret' <> :'admin' AND :'operator' <> :'admin' AND :'operator' <> :'secret' AS valid \gset
\if :valid
BEGIN;
REVOKE ALL ON DATABASE mi_fixture, postgres, template1 FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
CREATE ROLE mi_operator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD :'operator';
CREATE ROLE mi_runner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD :'secret';
GRANT CONNECT ON DATABASE mi_fixture TO mi_operator, mi_runner;
GRANT USAGE, CREATE ON SCHEMA public TO mi_operator;
GRANT USAGE ON SCHEMA public TO mi_runner;
COMMIT;
\else
DO $$ BEGIN RAISE EXCEPTION 'Use distinct random secrets for bootstrap, operator and runner'; END $$;
\endif

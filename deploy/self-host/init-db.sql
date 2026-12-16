-- Only executed by the official PostgreSQL entrypoint on an empty volume.
-- The web server gets a database owner, not the cluster superuser.
\getenv app_password APP_PASSWORD
CREATE ROLE incommon LOGIN PASSWORD :'app_password';
CREATE DATABASE incommon OWNER incommon;

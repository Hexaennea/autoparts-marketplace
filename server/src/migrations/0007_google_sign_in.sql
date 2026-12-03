-- "Continue with Google". google_uid is the Firebase/Google account id the account is linked to.
-- An account is linked the first time someone signs in with a Google address that matches its
-- email (Google has verified that address), or created on the spot if no account has that email.
-- Accounts created through Google get an unusable random password hash until they set one.

ALTER TABLE users ADD COLUMN google_uid TEXT;
CREATE UNIQUE INDEX users_google_uid_key ON users (google_uid) WHERE google_uid IS NOT NULL;

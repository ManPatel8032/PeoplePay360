-- Public showcase identities retain their role but can never mutate business data.
ALTER TABLE users ADD COLUMN is_demo BOOLEAN NOT NULL DEFAULT FALSE;

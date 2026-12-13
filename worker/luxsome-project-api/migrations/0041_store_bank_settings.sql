CREATE TABLE store_bank_settings (
 id INTEGER PRIMARY KEY CHECK(id=1),
 bank_name TEXT NOT NULL,
 account_name TEXT NOT NULL,
 account_number TEXT NOT NULL CHECK(length(account_number)=10 AND account_number NOT GLOB '*[^0-9]*'),
 updated_at TEXT NOT NULL
);

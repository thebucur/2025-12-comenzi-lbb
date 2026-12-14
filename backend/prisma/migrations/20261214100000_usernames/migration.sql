-- Logins are case insensitive. Refuse ambiguous account names, including concurrent creates.
CREATE UNIQUE INDEX "User_username_lower_key" ON "User" (lower(username));

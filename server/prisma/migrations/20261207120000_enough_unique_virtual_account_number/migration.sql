-- Second line of defense alongside EnoughAccount_bachsAccountId_key: that
-- index already guarantees our OWN system can never attribute two users
-- to the same provider alias/reference. This additionally guards against
-- the provider itself ever handing back the same real account number for
-- two different aliases, which we have no independent confirmation can
-- never happen.
CREATE UNIQUE INDEX "EnoughAccount_virtualAccountNumber_key" ON "EnoughAccount"("virtualAccountNumber");

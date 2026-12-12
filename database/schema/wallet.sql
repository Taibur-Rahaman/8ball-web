CREATE TABLE wallets (

    id UUID PRIMARY KEY,

    user_id UUID NOT NULL UNIQUE,

    currency VARCHAR(10) NOT NULL DEFAULT 'USDT',

    available_balance BIGINT NOT NULL DEFAULT 0,

    locked_balance BIGINT NOT NULL DEFAULT 0,

    created_at TIMESTAMP NOT NULL DEFAULT NOW(),

    updated_at TIMESTAMP NOT NULL DEFAULT NOW()

);

CREATE TABLE wallet_transactions (

    id UUID PRIMARY KEY,

    user_id UUID NOT NULL,

    type VARCHAR(30) NOT NULL,

    amount BIGINT NOT NULL,

    balance_before BIGINT NOT NULL,

    balance_after BIGINT NOT NULL,

    reference_id UUID,

    description TEXT,

    created_at TIMESTAMP NOT NULL DEFAULT NOW()

);


CREATE TABLE escrows (

    id UUID PRIMARY KEY,

    match_id UUID NOT NULL,

    user_id UUID NOT NULL,

    amount BIGINT NOT NULL,

    status VARCHAR(20) NOT NULL,

    created_at TIMESTAMP NOT NULL DEFAULT NOW()

);



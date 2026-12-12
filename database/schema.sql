CREATE TABLE users (

    id UUID PRIMARY KEY,

    username VARCHAR(30) UNIQUE,

    email VARCHAR(100) UNIQUE,

    password_hash TEXT,

    avatar TEXT,

    level INTEGER,

    exp INTEGER,

    rating INTEGER,

    coins BIGINT,

    gems BIGINT,

    country VARCHAR(50),

    created_at TIMESTAMP,

    updated_at TIMESTAMP

);

CREATE TABLE player_cues (

    id UUID PRIMARY KEY,

    user_id UUID,

    cue_id INTEGER,

    level INTEGER,

    equipped BOOLEAN

);

CREATE TABLE friends (

    id UUID PRIMARY KEY,

    user_one UUID,

    user_two UUID,

    status VARCHAR(20)

);

CREATE TABLE matches (

    id UUID PRIMARY KEY,

    winner UUID,

    loser UUID,

    entry_fee BIGINT,

    prize BIGINT,

    duration INTEGER,

    created_at TIMESTAMP

);

CREATE TABLE wallet_transactions (

    id UUID PRIMARY KEY,

    user_id UUID,

    type VARCHAR(30),

    amount BIGINT,

    created_at TIMESTAMP

);

CREATE TABLE tournaments (

    id UUID PRIMARY KEY,

    name VARCHAR(100),

    entry_fee BIGINT,

    prize BIGINT,

    max_players INTEGER,

    status VARCHAR(20)

);



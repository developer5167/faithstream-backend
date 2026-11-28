-- Up Migration
-- Baseline: schema of faithstream_db as of the 2026-04-27 dump.
-- Databases that already have these tables (production) must mark this
-- as applied instead of running it:
--   npm run migrate -- up 1 --fake

--
--

--
-- Name: uuid-ossp; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;

--
-- Name: EXTENSION "uuid-ossp"; Type: COMMENT; Schema: -; Owner: -
--

--
-- Name: ad_format; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.ad_format AS ENUM (
    'COVER_OVERLAY',
    'POWER_VIDEO',
    'APP_OPEN'
);

--
-- Name: ad_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.ad_status AS ENUM (
    'PENDING',
    'APPROVED',
    'REJECTED',
    'EXPIRED',
    'PAUSED',
    'DELETED'
);

--
-- Name: update_playlist_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_playlist_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$;

--
-- Name: ad_analytics; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ad_analytics (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ad_id uuid,
    user_id uuid,
    event_type character varying(50) NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

--
-- Name: admin_actions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_actions (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    admin_id uuid,
    action_type character varying(50),
    target_id uuid,
    description text,
    created_at timestamp without time zone DEFAULT now()
);

--
-- Name: advertisements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.advertisements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    advertiser_id uuid,
    title character varying(255) NOT NULL,
    ad_type public.ad_format NOT NULL,
    media_url text NOT NULL,
    landing_url text NOT NULL,
    start_time timestamp with time zone NOT NULL,
    end_time timestamp with time zone NOT NULL,
    payment_status character varying(50) DEFAULT 'PENDING'::character varying,
    payment_amount_inr integer NOT NULL,
    s3_key text,
    status public.ad_status DEFAULT 'PENDING'::public.ad_status,
    views_count integer DEFAULT 0,
    clicks_count integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    daily_budget_limit numeric(10,2) DEFAULT 500.00,
    total_spend numeric(10,2) DEFAULT 0.00,
    cpc_rate numeric(10,2) DEFAULT 5.00,
    cpm_rate numeric(10,2) DEFAULT 150.00
);

--
-- Name: advertiser_otps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.advertiser_otps (
    email character varying(255) NOT NULL,
    otp_code character varying(6) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    failed_attempts integer DEFAULT 0,
    is_verified boolean DEFAULT false
);

--
-- Name: advertiser_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.advertiser_tokens (
    advertiser_id uuid NOT NULL,
    token text NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

--
-- Name: advertisers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.advertisers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email character varying(255) NOT NULL,
    password_hash text NOT NULL,
    company_name character varying(255) NOT NULL,
    phone character varying(20),
    status character varying(50) DEFAULT 'ACTIVE'::character varying,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    email_verified boolean DEFAULT false,
    wallet_balance numeric(10,2) DEFAULT 0.00
);

--
-- Name: albums; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.albums (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    artist_user_id uuid,
    title character varying(200) NOT NULL,
    description text,
    language character varying(50),
    release_type character varying(20),
    cover_image_url text,
    status character varying(20) DEFAULT 'DRAFT'::character varying,
    created_at timestamp without time zone DEFAULT now(),
    published_at timestamp without time zone
);

--
-- Name: app_configs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.app_configs (
    key character varying(100) NOT NULL,
    value jsonb DEFAULT '{}'::jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now()
);

--
-- Name: artist_bank_details; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.artist_bank_details (
    id integer NOT NULL,
    artist_user_id uuid NOT NULL,
    payment_type character varying(10) NOT NULL,
    upi_id character varying(100),
    account_number character varying(50),
    ifsc_code character varying(20),
    account_name character varying(200),
    pan_number character varying(20),
    is_verified boolean DEFAULT false,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now(),
    CONSTRAINT artist_bank_details_payment_type_check CHECK (((payment_type)::text = ANY (ARRAY[('UPI'::character varying)::text, ('BANK'::character varying)::text])))
);

--
-- Name: artist_bank_details_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.artist_bank_details_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: artist_bank_details_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.artist_bank_details_id_seq OWNED BY public.artist_bank_details.id;

--
-- Name: artist_earnings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.artist_earnings (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    artist_user_id uuid,
    month character varying(7),
    total_streams integer,
    amount numeric(10,2),
    status character varying(20) DEFAULT 'PENDING'::character varying,
    created_at timestamp without time zone DEFAULT now(),
    paid_at timestamp without time zone,
    razorpay_payout_id character varying(100),
    payout_notes text
);

--
-- Name: artist_payout_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.artist_payout_requests (
    id integer NOT NULL,
    artist_user_id uuid NOT NULL,
    amount numeric(12,2) NOT NULL,
    status character varying(20) DEFAULT 'PENDING'::character varying,
    razorpay_payout_id character varying(100),
    failure_reason text,
    approved_by uuid,
    requested_at timestamp without time zone DEFAULT now(),
    processed_at timestamp without time zone,
    CONSTRAINT artist_payout_requests_status_check CHECK (((status)::text = ANY (ARRAY[('PENDING'::character varying)::text, ('PROCESSING'::character varying)::text, ('COMPLETED'::character varying)::text, ('FAILED'::character varying)::text])))
);

--
-- Name: artist_payout_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.artist_payout_requests_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: artist_payout_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.artist_payout_requests_id_seq OWNED BY public.artist_payout_requests.id;

--
-- Name: artist_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.artist_profiles (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid,
    artist_name character varying(150) NOT NULL,
    bio text,
    govt_id_url text NOT NULL,
    selfie_video_url text NOT NULL,
    verification_status character varying(20) DEFAULT 'REQUESTED'::character varying,
    verified_by uuid,
    verified_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now(),
    profile_image_url character varying DEFAULT 'https://placehold.co/400x400/png'::character varying
);

--
-- Name: artist_profiles_supportings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.artist_profiles_supportings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    artist_id uuid NOT NULL,
    supporting_links character varying(255)
);

--
-- Name: artist_wallets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.artist_wallets (
    id integer NOT NULL,
    artist_user_id uuid NOT NULL,
    balance numeric(12,2) DEFAULT 0.00,
    total_earned numeric(12,2) DEFAULT 0.00,
    total_paid_out numeric(12,2) DEFAULT 0.00,
    updated_at timestamp without time zone DEFAULT now()
);

--
-- Name: artist_wallets_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.artist_wallets_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: artist_wallets_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.artist_wallets_id_seq OWNED BY public.artist_wallets.id;

--
-- Name: complaints; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.complaints (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    content_id uuid,
    reported_by uuid,
    description text,
    status character varying(20) DEFAULT 'OPEN'::character varying,
    created_at timestamp without time zone DEFAULT now(),
    title character varying(255) DEFAULT 'Untitled Complaint'::character varying,
    content_type character varying(50) DEFAULT 'SONG'::character varying,
    admin_notes text,
    updated_at timestamp without time zone DEFAULT now(),
    artist_name character varying(255),
    song_name character varying(255),
    album_name character varying(255)
);

--
-- Name: favorite_albums; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.favorite_albums (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    album_id uuid NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: favorite_albums_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.favorite_albums_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: favorite_albums_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.favorite_albums_id_seq OWNED BY public.favorite_albums.id;

--
-- Name: favorite_artists; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.favorite_artists (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    artist_user_id uuid NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: favorite_artists_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.favorite_artists_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: favorite_artists_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.favorite_artists_id_seq OWNED BY public.favorite_artists.id;

--
-- Name: favorites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.favorites (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    song_id uuid NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: favorites_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.favorites_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: favorites_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.favorites_id_seq OWNED BY public.favorites.id;

--
-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    data jsonb DEFAULT '{}'::jsonb,
    is_read boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now()
);

--
-- Name: playlist_songs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.playlist_songs (
    id integer NOT NULL,
    playlist_id integer NOT NULL,
    song_id uuid NOT NULL,
    "position" integer DEFAULT 0,
    added_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: playlist_songs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.playlist_songs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: playlist_songs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.playlist_songs_id_seq OWNED BY public.playlist_songs.id;

--
-- Name: playlists; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.playlists (
    id integer NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    image_url text,
    user_id uuid NOT NULL,
    is_public boolean DEFAULT false,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: playlists_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.playlists_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: playlists_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.playlists_id_seq OWNED BY public.playlists.id;

--
-- Name: recently_played; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recently_played (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    song_id uuid NOT NULL,
    played_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: TABLE recently_played; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.recently_played IS 'Stores user recently played songs history';

--
-- Name: recently_played_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.recently_played_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: recently_played_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.recently_played_id_seq OWNED BY public.recently_played.id;

--
-- Name: song_disputes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.song_disputes (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    song_id uuid,
    existing_song_id uuid,
    status character varying(20) DEFAULT 'OPEN'::character varying,
    admin_decision text,
    created_at timestamp without time zone DEFAULT now(),
    resolved_at timestamp without time zone
);

--
-- Name: song_fingerprints; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.song_fingerprints (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    song_id uuid,
    fingerprint_hash text NOT NULL,
    created_at timestamp without time zone DEFAULT now()
);

--
-- Name: song_suggestions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.song_suggestions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    song_name text NOT NULL,
    ministry_name text NOT NULL,
    singer_name text,
    album_name text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: songs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.songs (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    artist_user_id uuid,
    album_id uuid,
    title character varying(200) NOT NULL,
    language character varying(50),
    genre character varying(50),
    lyrics text NOT NULL,
    description text,
    track_number integer,
    audio_original_url text NOT NULL,
    audio_processed_url text,
    fingerprint_hash text,
    status character varying(20) DEFAULT 'PENDING'::character varying,
    reject_reason text,
    created_at timestamp without time zone DEFAULT now(),
    published_at timestamp without time zone,
    cover_image_url text,
    singer text
);

--
-- Name: COLUMN songs.cover_image_url; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.songs.cover_image_url IS 'Cover image URL for standalone singles. If NULL, falls back to album cover_image_url';

--
-- Name: streams; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.streams (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    song_id uuid,
    user_id uuid,
    played_at timestamp without time zone DEFAULT now(),
    duration_seconds integer
);

--
-- Name: subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.subscriptions (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid,
    provider character varying(30),
    status character varying(20),
    started_at timestamp without time zone,
    expires_at timestamp without time zone,
    plan text DEFAULT 'PREMIUM'::text,
    amount numeric DEFAULT 99,
    razorpay_payment_id text
);

--
-- Name: support_tickets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.support_tickets (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    subject character varying(200) NOT NULL,
    message text NOT NULL,
    category character varying(50) NOT NULL,
    status character varying(20) DEFAULT 'OPEN'::character varying,
    admin_reply text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: support_tickets_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.support_tickets_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: support_tickets_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.support_tickets_id_seq OWNED BY public.support_tickets.id;

--
-- Name: user_fcm_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_fcm_tokens (
    user_id uuid NOT NULL,
    fcm_token text NOT NULL,
    updated_at timestamp with time zone DEFAULT now()
);

--
-- Name: user_follows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_follows (
    id integer NOT NULL,
    follower_user_id uuid NOT NULL,
    artist_user_id uuid NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

--
-- Name: user_follows_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_follows_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: user_follows_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_follows_id_seq OWNED BY public.user_follows.id;

--
-- Name: user_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_tokens (
    user_id uuid NOT NULL,
    token text NOT NULL,
    created_at timestamp without time zone DEFAULT now()
);

--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    name character varying(100) NOT NULL,
    email character varying(150),
    phone character varying(20),
    password_hash text,
    auth_provider character varying(50),
    role character varying(20) DEFAULT 'USER'::character varying,
    artist_status character varying(20) DEFAULT 'NONE'::character varying,
    is_admin boolean DEFAULT false,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now(),
    bio character varying DEFAULT 'Im a software engineer'::character varying,
    profile_pic_url character varying DEFAULT 'https://placehold.co/400x400/png'::character varying,
    copyright_strikes integer DEFAULT 0,
    is_blocked boolean DEFAULT false,
    is_deleted boolean DEFAULT false NOT NULL,
    deleted_at timestamp with time zone
);

--
-- Name: COLUMN users.is_deleted; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.users.is_deleted IS 'Soft-delete flag. When TRUE, user PII is anonymized. Set by the DELETE /api/users/profile endpoint.';

--
-- Name: COLUMN users.deleted_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.users.deleted_at IS 'Timestamp when the user requested account deletion.';

--
-- Name: wallet_transactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.wallet_transactions (
    id integer NOT NULL,
    advertiser_id uuid,
    amount numeric(10,2) NOT NULL,
    type character varying(50) NOT NULL,
    ad_id uuid,
    reference_id character varying(255),
    created_at timestamp with time zone DEFAULT now()
);

--
-- Name: wallet_transactions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.wallet_transactions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: wallet_transactions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.wallet_transactions_id_seq OWNED BY public.wallet_transactions.id;

--
-- Name: artist_bank_details id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_bank_details ALTER COLUMN id SET DEFAULT nextval('public.artist_bank_details_id_seq'::regclass);

--
-- Name: artist_payout_requests id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_payout_requests ALTER COLUMN id SET DEFAULT nextval('public.artist_payout_requests_id_seq'::regclass);

--
-- Name: artist_wallets id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_wallets ALTER COLUMN id SET DEFAULT nextval('public.artist_wallets_id_seq'::regclass);

--
-- Name: favorite_albums id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favorite_albums ALTER COLUMN id SET DEFAULT nextval('public.favorite_albums_id_seq'::regclass);

--
-- Name: favorite_artists id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favorite_artists ALTER COLUMN id SET DEFAULT nextval('public.favorite_artists_id_seq'::regclass);

--
-- Name: favorites id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favorites ALTER COLUMN id SET DEFAULT nextval('public.favorites_id_seq'::regclass);

--
-- Name: playlist_songs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.playlist_songs ALTER COLUMN id SET DEFAULT nextval('public.playlist_songs_id_seq'::regclass);

--
-- Name: playlists id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.playlists ALTER COLUMN id SET DEFAULT nextval('public.playlists_id_seq'::regclass);

--
-- Name: recently_played id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recently_played ALTER COLUMN id SET DEFAULT nextval('public.recently_played_id_seq'::regclass);

--
-- Name: support_tickets id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.support_tickets ALTER COLUMN id SET DEFAULT nextval('public.support_tickets_id_seq'::regclass);

--
-- Name: user_follows id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_follows ALTER COLUMN id SET DEFAULT nextval('public.user_follows_id_seq'::regclass);

--
-- Name: wallet_transactions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wallet_transactions ALTER COLUMN id SET DEFAULT nextval('public.wallet_transactions_id_seq'::regclass);

--
-- Name: ad_analytics ad_analytics_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ad_analytics
    ADD CONSTRAINT ad_analytics_pkey PRIMARY KEY (id);

--
-- Name: admin_actions admin_actions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_actions
    ADD CONSTRAINT admin_actions_pkey PRIMARY KEY (id);

--
-- Name: advertisements advertisements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.advertisements
    ADD CONSTRAINT advertisements_pkey PRIMARY KEY (id);

--
-- Name: advertiser_otps advertiser_otps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.advertiser_otps
    ADD CONSTRAINT advertiser_otps_pkey PRIMARY KEY (email);

--
-- Name: advertiser_tokens advertiser_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.advertiser_tokens
    ADD CONSTRAINT advertiser_tokens_pkey PRIMARY KEY (advertiser_id, token);

--
-- Name: advertisers advertisers_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.advertisers
    ADD CONSTRAINT advertisers_email_key UNIQUE (email);

--
-- Name: advertisers advertisers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.advertisers
    ADD CONSTRAINT advertisers_pkey PRIMARY KEY (id);

--
-- Name: albums albums_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.albums
    ADD CONSTRAINT albums_pkey PRIMARY KEY (id);

--
-- Name: app_configs app_configs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_configs
    ADD CONSTRAINT app_configs_pkey PRIMARY KEY (key);

--
-- Name: artist_bank_details artist_bank_details_artist_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_bank_details
    ADD CONSTRAINT artist_bank_details_artist_user_id_key UNIQUE (artist_user_id);

--
-- Name: artist_bank_details artist_bank_details_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_bank_details
    ADD CONSTRAINT artist_bank_details_pkey PRIMARY KEY (id);

--
-- Name: artist_earnings artist_earnings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_earnings
    ADD CONSTRAINT artist_earnings_pkey PRIMARY KEY (id);

--
-- Name: artist_payout_requests artist_payout_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_payout_requests
    ADD CONSTRAINT artist_payout_requests_pkey PRIMARY KEY (id);

--
-- Name: artist_profiles artist_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_profiles
    ADD CONSTRAINT artist_profiles_pkey PRIMARY KEY (id);

--
-- Name: artist_profiles_supportings artist_profiles_supportings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_profiles_supportings
    ADD CONSTRAINT artist_profiles_supportings_pkey PRIMARY KEY (id);

--
-- Name: artist_profiles artist_profiles_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_profiles
    ADD CONSTRAINT artist_profiles_user_id_key UNIQUE (user_id);

--
-- Name: artist_wallets artist_wallets_artist_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_wallets
    ADD CONSTRAINT artist_wallets_artist_user_id_key UNIQUE (artist_user_id);

--
-- Name: artist_wallets artist_wallets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_wallets
    ADD CONSTRAINT artist_wallets_pkey PRIMARY KEY (id);

--
-- Name: complaints complaints_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.complaints
    ADD CONSTRAINT complaints_pkey PRIMARY KEY (id);

--
-- Name: favorite_albums favorite_albums_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favorite_albums
    ADD CONSTRAINT favorite_albums_pkey PRIMARY KEY (id);

--
-- Name: favorite_albums favorite_albums_user_id_album_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favorite_albums
    ADD CONSTRAINT favorite_albums_user_id_album_id_key UNIQUE (user_id, album_id);

--
-- Name: favorite_artists favorite_artists_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favorite_artists
    ADD CONSTRAINT favorite_artists_pkey PRIMARY KEY (id);

--
-- Name: favorite_artists favorite_artists_user_id_artist_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favorite_artists
    ADD CONSTRAINT favorite_artists_user_id_artist_user_id_key UNIQUE (user_id, artist_user_id);

--
-- Name: favorites favorites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favorites
    ADD CONSTRAINT favorites_pkey PRIMARY KEY (id);

--
-- Name: favorites favorites_user_id_song_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favorites
    ADD CONSTRAINT favorites_user_id_song_id_key UNIQUE (user_id, song_id);

--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);

--
-- Name: playlist_songs playlist_songs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.playlist_songs
    ADD CONSTRAINT playlist_songs_pkey PRIMARY KEY (id);

--
-- Name: playlist_songs playlist_songs_playlist_id_song_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.playlist_songs
    ADD CONSTRAINT playlist_songs_playlist_id_song_id_key UNIQUE (playlist_id, song_id);

--
-- Name: playlists playlists_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.playlists
    ADD CONSTRAINT playlists_pkey PRIMARY KEY (id);

--
-- Name: recently_played recently_played_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recently_played
    ADD CONSTRAINT recently_played_pkey PRIMARY KEY (id);

--
-- Name: recently_played recently_played_user_id_song_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recently_played
    ADD CONSTRAINT recently_played_user_id_song_id_key UNIQUE (user_id, song_id);

--
-- Name: song_disputes song_disputes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.song_disputes
    ADD CONSTRAINT song_disputes_pkey PRIMARY KEY (id);

--
-- Name: song_fingerprints song_fingerprints_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.song_fingerprints
    ADD CONSTRAINT song_fingerprints_pkey PRIMARY KEY (id);

--
-- Name: song_suggestions song_suggestions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.song_suggestions
    ADD CONSTRAINT song_suggestions_pkey PRIMARY KEY (id);

--
-- Name: songs songs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.songs
    ADD CONSTRAINT songs_pkey PRIMARY KEY (id);

--
-- Name: streams streams_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.streams
    ADD CONSTRAINT streams_pkey PRIMARY KEY (id);

--
-- Name: subscriptions subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_pkey PRIMARY KEY (id);

--
-- Name: subscriptions subscriptions_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_user_id_key UNIQUE (user_id);

--
-- Name: support_tickets support_tickets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.support_tickets
    ADD CONSTRAINT support_tickets_pkey PRIMARY KEY (id);

--
-- Name: artist_earnings unique_artist_month; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_earnings
    ADD CONSTRAINT unique_artist_month UNIQUE (artist_user_id, month);

--
-- Name: user_fcm_tokens user_fcm_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_fcm_tokens
    ADD CONSTRAINT user_fcm_tokens_pkey PRIMARY KEY (user_id);

--
-- Name: user_follows user_follows_follower_user_id_artist_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_follows
    ADD CONSTRAINT user_follows_follower_user_id_artist_user_id_key UNIQUE (follower_user_id, artist_user_id);

--
-- Name: user_follows user_follows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_follows
    ADD CONSTRAINT user_follows_pkey PRIMARY KEY (id);

--
-- Name: user_tokens user_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_tokens
    ADD CONSTRAINT user_tokens_pkey PRIMARY KEY (user_id, token);

--
-- Name: users users_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_key UNIQUE (email);

--
-- Name: users users_phone_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_phone_key UNIQUE (phone);

--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

--
-- Name: wallet_transactions wallet_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wallet_transactions
    ADD CONSTRAINT wallet_transactions_pkey PRIMARY KEY (id);

--
-- Name: idx_artist_bank_details_artist; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_artist_bank_details_artist ON public.artist_bank_details USING btree (artist_user_id);

--
-- Name: idx_artist_payout_requests_artist; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_artist_payout_requests_artist ON public.artist_payout_requests USING btree (artist_user_id);

--
-- Name: idx_artist_payout_requests_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_artist_payout_requests_status ON public.artist_payout_requests USING btree (status);

--
-- Name: idx_artist_wallets_artist; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_artist_wallets_artist ON public.artist_wallets USING btree (artist_user_id);

--
-- Name: idx_favorite_albums_album_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_favorite_albums_album_id ON public.favorite_albums USING btree (album_id);

--
-- Name: idx_favorite_albums_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_favorite_albums_user_id ON public.favorite_albums USING btree (user_id);

--
-- Name: idx_favorite_artists_artist_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_favorite_artists_artist_user_id ON public.favorite_artists USING btree (artist_user_id);

--
-- Name: idx_favorite_artists_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_favorite_artists_user_id ON public.favorite_artists USING btree (user_id);

--
-- Name: idx_favorites_song_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_favorites_song_id ON public.favorites USING btree (song_id);

--
-- Name: idx_favorites_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_favorites_user_id ON public.favorites USING btree (user_id);

--
-- Name: idx_fingerprint_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_fingerprint_hash ON public.song_fingerprints USING btree (fingerprint_hash);

--
-- Name: idx_notifications_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_created_at ON public.notifications USING btree (created_at);

--
-- Name: idx_notifications_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_user_id ON public.notifications USING btree (user_id);

--
-- Name: idx_playlist_songs_playlist_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_playlist_songs_playlist_id ON public.playlist_songs USING btree (playlist_id);

--
-- Name: idx_playlist_songs_song_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_playlist_songs_song_id ON public.playlist_songs USING btree (song_id);

--
-- Name: idx_playlists_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_playlists_user_id ON public.playlists USING btree (user_id);

--
-- Name: idx_recently_played_song; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_recently_played_song ON public.recently_played USING btree (song_id);

--
-- Name: idx_recently_played_user_played_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_recently_played_user_played_at ON public.recently_played USING btree (user_id, played_at DESC);

--
-- Name: idx_song_suggestions_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_song_suggestions_created_at ON public.song_suggestions USING btree (created_at DESC);

--
-- Name: idx_support_tickets_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_support_tickets_status ON public.support_tickets USING btree (status);

--
-- Name: idx_support_tickets_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_support_tickets_user ON public.support_tickets USING btree (user_id);

--
-- Name: idx_user_follows_artist_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_follows_artist_id ON public.user_follows USING btree (artist_user_id);

--
-- Name: idx_user_follows_follower_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_follows_follower_id ON public.user_follows USING btree (follower_user_id);

--
-- Name: idx_users_is_deleted; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_users_is_deleted ON public.users USING btree (is_deleted) WHERE (is_deleted = false);

--
-- Name: idx_wallet_tx_ad; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_wallet_tx_ad ON public.wallet_transactions USING btree (ad_id);

--
-- Name: idx_wallet_tx_advertiser; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_wallet_tx_advertiser ON public.wallet_transactions USING btree (advertiser_id);

--
-- Name: playlists trigger_update_playlist_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trigger_update_playlist_timestamp BEFORE UPDATE ON public.playlists FOR EACH ROW EXECUTE FUNCTION public.update_playlist_updated_at();

--
-- Name: ad_analytics ad_analytics_ad_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ad_analytics
    ADD CONSTRAINT ad_analytics_ad_id_fkey FOREIGN KEY (ad_id) REFERENCES public.advertisements(id) ON DELETE CASCADE;

--
-- Name: ad_analytics ad_analytics_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ad_analytics
    ADD CONSTRAINT ad_analytics_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;

--
-- Name: admin_actions admin_actions_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_actions
    ADD CONSTRAINT admin_actions_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id);

--
-- Name: advertisements advertisements_advertiser_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.advertisements
    ADD CONSTRAINT advertisements_advertiser_id_fkey FOREIGN KEY (advertiser_id) REFERENCES public.advertisers(id) ON DELETE CASCADE;

--
-- Name: advertiser_tokens advertiser_tokens_advertiser_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.advertiser_tokens
    ADD CONSTRAINT advertiser_tokens_advertiser_id_fkey FOREIGN KEY (advertiser_id) REFERENCES public.advertisers(id) ON DELETE CASCADE;

--
-- Name: albums albums_artist_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.albums
    ADD CONSTRAINT albums_artist_user_id_fkey FOREIGN KEY (artist_user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: artist_bank_details artist_bank_details_artist_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_bank_details
    ADD CONSTRAINT artist_bank_details_artist_user_id_fkey FOREIGN KEY (artist_user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: artist_earnings artist_earnings_artist_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_earnings
    ADD CONSTRAINT artist_earnings_artist_user_id_fkey FOREIGN KEY (artist_user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: artist_payout_requests artist_payout_requests_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_payout_requests
    ADD CONSTRAINT artist_payout_requests_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id);

--
-- Name: artist_payout_requests artist_payout_requests_artist_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_payout_requests
    ADD CONSTRAINT artist_payout_requests_artist_user_id_fkey FOREIGN KEY (artist_user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: artist_profiles artist_profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_profiles
    ADD CONSTRAINT artist_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: artist_profiles artist_profiles_verified_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_profiles
    ADD CONSTRAINT artist_profiles_verified_by_fkey FOREIGN KEY (verified_by) REFERENCES public.users(id);

--
-- Name: artist_wallets artist_wallets_artist_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_wallets
    ADD CONSTRAINT artist_wallets_artist_user_id_fkey FOREIGN KEY (artist_user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: complaints complaints_reported_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.complaints
    ADD CONSTRAINT complaints_reported_by_fkey FOREIGN KEY (reported_by) REFERENCES public.users(id);

--
-- Name: favorite_albums favorite_albums_album_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favorite_albums
    ADD CONSTRAINT favorite_albums_album_id_fkey FOREIGN KEY (album_id) REFERENCES public.albums(id) ON DELETE CASCADE;

--
-- Name: favorite_albums favorite_albums_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favorite_albums
    ADD CONSTRAINT favorite_albums_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: favorite_artists favorite_artists_artist_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favorite_artists
    ADD CONSTRAINT favorite_artists_artist_user_id_fkey FOREIGN KEY (artist_user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: favorite_artists favorite_artists_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favorite_artists
    ADD CONSTRAINT favorite_artists_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: favorites favorites_song_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favorites
    ADD CONSTRAINT favorites_song_id_fkey FOREIGN KEY (song_id) REFERENCES public.songs(id) ON DELETE CASCADE;

--
-- Name: favorites favorites_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favorites
    ADD CONSTRAINT favorites_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: artist_profiles_supportings fk_artist; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_profiles_supportings
    ADD CONSTRAINT fk_artist FOREIGN KEY (artist_id) REFERENCES public.artist_profiles(id) ON DELETE CASCADE;

--
-- Name: notifications notifications_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: playlist_songs playlist_songs_playlist_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.playlist_songs
    ADD CONSTRAINT playlist_songs_playlist_id_fkey FOREIGN KEY (playlist_id) REFERENCES public.playlists(id) ON DELETE CASCADE;

--
-- Name: playlist_songs playlist_songs_song_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.playlist_songs
    ADD CONSTRAINT playlist_songs_song_id_fkey FOREIGN KEY (song_id) REFERENCES public.songs(id) ON DELETE CASCADE;

--
-- Name: playlists playlists_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.playlists
    ADD CONSTRAINT playlists_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: recently_played recently_played_song_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recently_played
    ADD CONSTRAINT recently_played_song_id_fkey FOREIGN KEY (song_id) REFERENCES public.songs(id) ON DELETE CASCADE;

--
-- Name: recently_played recently_played_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recently_played
    ADD CONSTRAINT recently_played_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: song_disputes song_disputes_existing_song_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.song_disputes
    ADD CONSTRAINT song_disputes_existing_song_id_fkey FOREIGN KEY (existing_song_id) REFERENCES public.songs(id) ON DELETE CASCADE;

--
-- Name: song_disputes song_disputes_song_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.song_disputes
    ADD CONSTRAINT song_disputes_song_id_fkey FOREIGN KEY (song_id) REFERENCES public.songs(id) ON DELETE CASCADE;

--
-- Name: song_fingerprints song_fingerprints_song_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.song_fingerprints
    ADD CONSTRAINT song_fingerprints_song_id_fkey FOREIGN KEY (song_id) REFERENCES public.songs(id) ON DELETE CASCADE;

--
-- Name: songs songs_album_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.songs
    ADD CONSTRAINT songs_album_id_fkey FOREIGN KEY (album_id) REFERENCES public.albums(id) ON DELETE SET NULL;

--
-- Name: songs songs_artist_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.songs
    ADD CONSTRAINT songs_artist_user_id_fkey FOREIGN KEY (artist_user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: streams streams_song_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.streams
    ADD CONSTRAINT streams_song_id_fkey FOREIGN KEY (song_id) REFERENCES public.songs(id) ON DELETE CASCADE;

--
-- Name: streams streams_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.streams
    ADD CONSTRAINT streams_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: subscriptions subscriptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: support_tickets support_tickets_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.support_tickets
    ADD CONSTRAINT support_tickets_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: user_fcm_tokens user_fcm_tokens_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_fcm_tokens
    ADD CONSTRAINT user_fcm_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: user_follows user_follows_artist_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_follows
    ADD CONSTRAINT user_follows_artist_user_id_fkey FOREIGN KEY (artist_user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: user_follows user_follows_follower_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_follows
    ADD CONSTRAINT user_follows_follower_user_id_fkey FOREIGN KEY (follower_user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: user_tokens user_tokens_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_tokens
    ADD CONSTRAINT user_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: wallet_transactions wallet_transactions_ad_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wallet_transactions
    ADD CONSTRAINT wallet_transactions_ad_id_fkey FOREIGN KEY (ad_id) REFERENCES public.advertisements(id) ON DELETE SET NULL;

--
-- Name: wallet_transactions wallet_transactions_advertiser_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wallet_transactions
    ADD CONSTRAINT wallet_transactions_advertiser_id_fkey FOREIGN KEY (advertiser_id) REFERENCES public.advertisers(id) ON DELETE CASCADE;

--
--


-- Down Migration
-- Intentionally irreversible: dropping the baseline would delete every table.

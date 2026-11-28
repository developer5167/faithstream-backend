-- Up Migration
-- Production was changed by hand after the baseline: new users get an
-- empty profile picture instead of a placeholder URL. Match it here.
ALTER TABLE users ALTER COLUMN profile_pic_url SET DEFAULT '';

-- Down Migration
ALTER TABLE users ALTER COLUMN profile_pic_url SET DEFAULT 'https://placehold.co/400x400/png';

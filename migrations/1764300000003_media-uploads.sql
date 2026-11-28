-- Up Migration
-- Every presigned upload the API issues, and to whom. Records that store a
-- file URL (songs, albums, ads, profiles, artist applications) may only
-- reference files issued to the same account (admins: any issued file), so
-- one account can't point its records at another account's files and have
-- them deleted by a cleanup or rejection.
CREATE TABLE media_uploads (
  s3_key        text PRIMARY KEY,
  uploader_id   uuid        NOT NULL,
  uploader_type varchar(20) NOT NULL CHECK (uploader_type IN ('user', 'advertiser')),
  upload_type   varchar(50) NOT NULL,
  content_type  varchar(100) NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX media_uploads_uploader_idx ON media_uploads (uploader_id);

-- Down Migration
DROP TABLE media_uploads;

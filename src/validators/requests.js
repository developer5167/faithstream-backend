/**
 * Request schemas for every route, grouped by route file.
 * Each entry is passed to validate({ params, query, body }).
 * Field rules come from what the controllers/services actually read.
 */
const f = require('./fields');
const { z } = f;

const P = {
  id: { params: { id: f.id } },
  intId: { params: { id: f.intId } },
  songId: { params: { songId: f.id } },
  albumId: { params: { albumId: f.id } },
  artistId: { params: { artistId: f.id } },
  userId: { params: { userId: f.id } },
};
const pageQuery = { query: { page: f.page, limit: f.limit, search: f.search } };

// ── Songs & albums ───────────────────────────────────────────────────────────
const songFields = {
  title: f.text(200),
  // Required key; may be empty (album tracks). Apps require it for single songs.
  lyrics: z.string({ message: 'is required' }).trim().max(50_000, 'must be 50000 characters or less'),
  description: f.optText(5000),
  language: f.optText(50),
  genre: f.optText(50),
  singer: f.optText(200),
  track_number: z.coerce.number().int().min(1).max(999).nullish(),
  album_id: f.id.nullish(),
  audio_original_url: f.fileUrl,
  cover_image_url: f.fileUrl,
  artist_user_id: f.id.optional(),
};
const songUpdate = Object.fromEntries(Object.entries(songFields).map(([k, v]) => [k, v.optional()]));

const albumFields = {
  title: f.text(200),
  description: f.optText(5000),
  language: f.optText(50),
  release_type: f.releaseType.optional(),
  cover_image_url: f.fileUrl,
  artist_user_id: f.id.optional(),
};
const albumUpdate = Object.fromEntries(Object.entries(albumFields).map(([k, v]) => [k, v.optional()]));

module.exports = {
  ad: {
    next: { query: { type: f.adType.optional() } },
    track: { body: { adId: f.id, type: z.enum(['VIEW', 'CLICK']) } },
    create: {
      body: z.looseObject({
        title: f.text(255),
        ad_type: f.adType,
        media_url: f.httpUrl,
        landing_url: f.httpUrl,
        start_time: z.iso.datetime({ offset: true, message: 'must be an ISO date-time' }),
        end_time: z.iso.datetime({ offset: true, message: 'must be an ISO date-time' }),
        daily_budget_limit: f.rupees(1_000_000).optional(),
      }).refine((b) => new Date(b.end_time) > new Date(b.start_time), { message: 'must be after start_time', path: ['end_time'] }),
    },
    byId: P.id,
    review: { ...P.id, body: { status: z.enum(['APPROVED', 'REJECTED']) } },
  },

  admin: {
    payoutTrigger: { body: { month: f.month } },
    markPaid: { body: { payout_id: z.union([f.id, f.intId]) } },
    approvePayoutRequest: P.intId,
    payoutRequests: { query: { status: z.enum(['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED']).optional() } },
    verifiedArtists: pageQuery,
    verifiedArtist: P.artistId,
    submitAlbumForArtist: { body: { album_id: f.id, artist_user_id: f.id } },
    createArtist: { body: { name: f.text(100), email: f.email, artist_name: f.text(100), bio: f.optText(2000) } },
    mergeSongs: { body: { master_id: f.id, duplicate_id: f.id } },
    updateAppConfig: {
      body: {
        key: z.string().regex(/^[a-z0-9_]{1,100}$/, 'must be lowercase letters, digits or _'),
        value: z.looseObject({
          version_code: z.coerce.number().int().min(0).max(1_000_000_000).optional(),
          version_name: f.optText(50),
          is_mandatory: f.bool.optional(),
          update_url: z.union([f.httpUrl, z.literal('')]).optional(),
          update_message: f.optText(500),
        }),
      },
    },
  },

  advertiserAuth: {
    email: { body: { email: f.email } },
    emailOtp: { body: { email: f.email, otp: f.otp } },
    signup: { body: { companyName: f.text(255), email: f.email, password: f.newPassword, phone: f.optText(20), verified_email_token: f.token } },
    login: { body: { email: f.email, password: f.password } },
    reset: { body: { reset_token: f.token, new_password: f.newPassword } },
  },

  album: {
    create: { body: albumFields },
    createForArtist: { body: { ...albumFields, artist_user_id: f.id } },
    byId: P.id,
    update: { ...P.id, body: albumUpdate },
    submit: { body: { album_id: f.id } },
    tracks: P.albumId,
    approve: { body: { albumId: f.id } },
    reject: { body: { albumId: f.id, reason: f.optText(1000) } },
    submitForArtist: { body: { album_id: f.id, artist_user_id: f.id } },
  },

  artist: {
    request: {
      body: {
        artist_name: f.text(100),
        bio: f.optText(2000),
        govt_id_url: f.fileUrl,
        selfie_video_url: f.fileUrl,
        supporting_links: z.array(z.string().trim().max(2048)).max(10, 'at most 10 links').nullish(),
      },
    },
    byId: P.id,
    approve: { body: { artistId: f.id } },
    reject: { body: { artistId: f.id, reason: f.optText(1000) } },
    verified: pageQuery,
    byArtistId: P.artistId,
    byUserId: P.userId,
  },

  auth: {
    register: { body: { name: f.text(100), email: f.email, password: f.newPassword, verified_email_token: f.token } },
    login: { body: { email: f.email, password: f.password } },
    refresh: { body: { refreshToken: f.token } },
    email: { body: { email: f.email } },
    emailOtp: { body: { email: f.email, otp: f.otp } },
    reset: { body: { reset_token: f.token, new_password: f.newPassword } },
  },

  complaint: {
    create: {
      body: {
        title: f.text(200),
        description: f.text(5000),
        content_type: z.enum(['SONG', 'ALBUM', 'ARTIST']).nullish(),
        content_id: f.id.nullish(),
        song_name: f.optText(200),
        album_name: f.optText(200),
        artist_name: f.optText(200),
      },
    },
    searchSongs: { query: { q: f.text(100) } },
    linkContent: { body: { complaint_id: f.id, content_id: f.id, content_type: z.enum(['SONG', 'ALBUM', 'ARTIST']).optional() } },
    resolve: {
      body: {
        complaint_id: f.id,
        action: z.string().transform((s) => s.toUpperCase()).pipe(z.enum(['RESTORE', 'REMOVE', 'MERGE'])),
        master_song_id: f.id.nullish(),
      },
    },
  },

  dispute: { resolve: { body: { dispute_id: f.id, winner_song_id: f.id } } },

  favorite: {
    songId: P.songId,
    add: { body: { song_id: f.id } },
    artistId: P.artistId,
    albumId: P.albumId,
  },

  follow: {
    artistId: P.artistId,
    top: { query: { limit: f.limit } },
  },

  notification: {
    registerToken: { body: { fcm_token: f.token } },
    list: { query: { page: f.page, limit: f.limit } },
    byId: P.id,
  },

  payout: {
    bankDetails: {
      body: z.looseObject({
        payment_type: z.enum(['UPI', 'BANK']),
        upi_id: z.string().trim().regex(/^[\w.-]{2,256}@[a-zA-Z]{2,64}$/, 'must be a valid UPI ID').nullish(),
        account_number: z.string().trim().regex(/^\d{9,18}$/, 'must be 9 to 18 digits').nullish(),
        ifsc_code: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'must be a valid IFSC code').nullish(),
        account_name: f.optText(100),
      }),
    },
    withdraw: { body: { amount: f.rupees(1_000_000) } },
  },

  playlist: {
    byId: P.intId,
    create: { body: { name: f.text(100), description: f.optText(500), is_public: f.bool.optional() } },
    update: { ...P.intId, body: { name: f.text(100).optional(), description: f.optText(500), is_public: f.bool.optional() } },
    addSong: { ...P.intId, body: { song_id: f.id } },
    removeSong: { params: { id: f.intId, songId: f.id } },
  },

  redirect: { byId: P.id },

  search: { query: { q: f.search } },

  song: {
    create: { body: songFields },
    createForArtist: { body: { ...songFields, artist_user_id: f.id } },
    byId: P.id,
    update: { ...P.id, body: songUpdate },
    approve: { body: { songId: f.id } },
    reject: { body: { songId: f.id, reason: f.optText(1000) } },
  },

  songSuggestion: {
    create: { body: { song_name: f.text(200), singer_name: f.optText(200), album_name: f.optText(200), ministry_name: f.optText(200) } },
    byId: P.id,
  },

  stream: {
    songId: P.songId,
    hls: { ...P.songId, query: { token: f.token } },
    log: {
      body: {
        song_id: f.id,
        duration_listened: z.coerce.number().min(0).max(86_400).optional(),
        duration: z.coerce.number().min(0).max(86_400).optional(),
      },
    },
    logPlayed: { body: { song_id: f.id } },
  },

  subscription: {
    verifyPayment: {
      body: { razorpay_order_id: f.text(100), razorpay_payment_id: f.text(100), razorpay_signature: f.text(256) },
    },
    adminList: { query: { page: f.page, limit: f.limit, status: z.enum(['ACTIVE', 'EXPIRED', 'CANCELLED', 'PENDING']).optional() } },
    adminStats: { query: { month: f.month.optional() } },
    grant: { body: { userId: f.id, action: z.enum(['grant', 'revoke']) } },
  },

  supportTicket: {
    create: { body: { subject: f.text(200), description: f.text(5000), category: f.optText(50) } },
    reply: { body: { ticket_id: f.intId, admin_reply: f.text(5000), status: f.ticketStatus.optional() } },
  },

  tracks: { albumId: P.albumId },

  upload: {
    presign: {
      body: {
        fileName: f.text(255).refine((n) => !/[\\/\0]/.test(n), 'must be a file name, not a path'),
        contentType: f.text(100),
        uploadType: z.enum(['album_cover', 'song_cover', 'song_audio', 'artist_profile', 'user_profile',
          'admin_upload', 'artist_selfie_video', 'ad_image', 'ad_video']),
        // Becomes part of the S3 key: letters, digits, - and _ only.
        resourceId: z.coerce.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/, 'must be letters, digits, - or _').nullish(),
      },
    },
  },

  user: {
    updateProfile: {
      body: { name: f.text(100).optional(), phone: f.optText(20), bio: f.optText(2000), profile_pic_url: f.fileUrl },
    },
  },

  verifiedArtist: { artistId: P.artistId },

  wallet: {
    depositOrder: { body: { amountInr: f.rupees(500_000) } },
    depositVerify: { body: { razorpayOrderId: f.text(100), razorpayPaymentId: f.text(100), razorpaySignature: f.text(256) } },
  },
};

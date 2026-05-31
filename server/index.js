import cors from 'cors';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import multer from 'multer';
import { pool } from './db.js';

dotenv.config({ path: new URL('./.env', import.meta.url) });

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const uploadsDir = process.env.UPLOADS_DIR || path.join(__dirname, 'uploads');
const app = express();
const port = Number(process.env.PORT || process.env.API_PORT || 4000);
const scryptAsync = promisify(scrypt);

await fs.mkdir(uploadsDir, { recursive: true });

app.use(cors({ origin: true }));
app.use(express.json());
app.use('/uploads', express.static(uploadsDir));

const storage = multer.diskStorage({
  destination: uploadsDir,
  filename(_req, file, callback) {
    callback(null, `${Date.now()}-${randomUUID()}-${safeFileName(file.originalname)}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 12,
  },
  fileFilter(_req, file, callback) {
    if (!file.mimetype.startsWith('image/')) {
      callback(new Error('Only image uploads are allowed.'));
      return;
    }

    callback(null, true);
  },
});

function safeFileName(fileName) {
  const [name, extension = 'jpg'] = fileName.split(/\.(?=[^.]+$)/);
  const safeName = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '') || 'photo';
  const safeExtension = extension.toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  return `${safeName}.${safeExtension}`;
}

function makeSlug(value) {
  const base = value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '');

  return `${base || 'memorial'}-${Date.now().toString(36)}`;
}

function publicUploadUrl(req, fileName) {
  const baseUrl = process.env.PUBLIC_UPLOAD_URL || `${req.protocol}://${req.get('host')}/uploads`;
  return `${baseUrl.replace(/\/$/, '')}/${encodeURIComponent(fileName)}`;
}

function normalizeBooleanRow(row) {
  return {
    ...row,
    published: Boolean(row.published),
  };
}

function publicMemorialRow(row) {
  return normalizeBooleanRow(row);
}

function attachRelations(memorials, eulogies, photos) {
  return memorials.map((memorial) => ({
    ...publicMemorialRow(memorial),
    eulogies: eulogies
      .filter((eulogy) => eulogy.memorial_id === memorial.id)
      .map(normalizeBooleanRow),
    photos: photos.filter((photo) => photo.memorial_id === memorial.id),
  }));
}

async function getMemorialById(connection, memorialId) {
  const [[memorial]] = await connection.execute(
    'select * from memorials where id = :memorialId and published = 1 limit 1',
    { memorialId },
  );

  if (!memorial) return null;

  const [eulogies] = await connection.execute(
    'select * from eulogy_entries where memorial_id = :memorialId and published = 1 order by created_at desc',
    { memorialId },
  );
  const [photos] = await connection.execute(
    'select * from memorial_photos where memorial_id = :memorialId order by position asc, created_at asc',
    { memorialId },
  );

  return attachRelations([memorial], eulogies, photos)[0];
}

function photoRowsFromFiles(req, files, memorialId, startPosition = 0) {
  return files.map((file, index) => ({
    id: randomUUID(),
    memorial_id: memorialId,
    image_url: publicUploadUrl(req, file.filename),
    storage_path: file.filename,
    caption: file.originalname,
    position: startPosition + index,
  }));
}

async function insertPhotoRows(connection, photos) {
  if (photos.length === 0) return;

  await connection.query(
    `insert into memorial_photos
      (id, memorial_id, image_url, storage_path, caption, position)
    values ?`,
    [photos.map((photo) => [
      photo.id,
      photo.memorial_id,
      photo.image_url,
      photo.storage_path,
      photo.caption,
      photo.position,
    ])],
  );
}

async function removeUploadedFiles(files) {
  await Promise.all(files.map(async (file) => {
    if (!file.storage_path) return;

    try {
      await fs.unlink(path.join(uploadsDir, file.storage_path));
    } catch {
      // Missing files should not block database cleanup.
    }
  }));
}

function requiredField(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function optionalText(value) {
  return requiredField(value) ? value.trim() : null;
}

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

function publicAccount(account) {
  return {
    id: account.id,
    name: account.name,
    email: account.email,
    role: account.role || 'creator',
  };
}

async function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const hash = await scryptAsync(password, salt, 64);
  return {
    hash: hash.toString('hex'),
    salt,
  };
}

async function verifyPassword(password, account) {
  const { hash } = await hashPassword(password, account.password_salt);
  const expected = Buffer.from(account.password_hash, 'hex');
  const actual = Buffer.from(hash, 'hex');

  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

async function createSession(accountId) {
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

  await pool.execute(
    `insert into creator_sessions
      (token, account_id, expires_at)
    values
      (:token, :accountId, :expiresAt)`,
    {
      token,
      accountId,
      expiresAt,
    },
  );

  return token;
}

function getBearerToken(req) {
  const value = req.get('authorization') || '';
  const [scheme, token] = value.split(' ');

  return scheme?.toLowerCase() === 'bearer' ? token : '';
}

async function getAuthenticatedAccount(req) {
  const token = getBearerToken(req);
  if (!token) return null;

  const [[account]] = await pool.execute(
    `select creator_accounts.id, creator_accounts.name, creator_accounts.email, creator_accounts.role
      from creator_sessions
      inner join creator_accounts on creator_accounts.id = creator_sessions.account_id
      where creator_sessions.token = :token
        and creator_sessions.expires_at > now()
      limit 1`,
    { token },
  );

  return account || null;
}

async function requireAuthenticatedAccount(req, res) {
  const account = await getAuthenticatedAccount(req);

  if (!account) {
    res.status(401).json({ message: 'Please log in with the memorial creator account.' });
    return null;
  }

  return account;
}

async function ensureCreatorCanDelete(req, res, connection, memorialId) {
  const account = await requireAuthenticatedAccount(req, res);
  if (!account) return false;

  const [[memorial]] = await connection.execute(
    'select creator_account_id from memorials where id = :memorialId limit 1',
    { memorialId },
  );

  if (!memorial) {
    res.status(404).json({ message: 'Memorial not found.' });
    return false;
  }

  if (account.role !== 'admin' && memorial.creator_account_id !== account.id) {
    res.status(403).json({ message: 'Only the memorial creator or an admin can delete items from this memorial.' });
    return false;
  }

  return true;
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/api/auth/register', async (req, res, next) => {
  try {
    if (!requiredField(req.body.name) || !requiredField(req.body.email) || !requiredField(req.body.password)) {
      res.status(400).json({ message: 'Name, email, and password are required.' });
      return;
    }

    if (req.body.password.length < 6) {
      res.status(400).json({ message: 'Password must be at least 6 characters.' });
      return;
    }

    const email = normalizeEmail(req.body.email);
    const { hash, salt } = await hashPassword(req.body.password);
    const accountId = randomUUID();

    await pool.execute(
      `insert into creator_accounts
        (id, name, email, password_hash, password_salt)
      values
        (:id, :name, :email, :passwordHash, :passwordSalt)`,
      {
        id: accountId,
        name: req.body.name.trim(),
        email,
        passwordHash: hash,
        passwordSalt: salt,
      },
    );

    const token = await createSession(accountId);

    res.status(201).json({
      token,
      user: {
        id: accountId,
        name: req.body.name.trim(),
        email,
        role: 'creator',
      },
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      res.status(409).json({ message: 'An account with this email already exists.' });
      return;
    }

    next(error);
  }
});

app.post('/api/auth/login', async (req, res, next) => {
  try {
    if (!requiredField(req.body.email) || !requiredField(req.body.password)) {
      res.status(400).json({ message: 'Email and password are required.' });
      return;
    }

    const [[account]] = await pool.execute(
      'select * from creator_accounts where email = :email limit 1',
      { email: normalizeEmail(req.body.email) },
    );

    if (!account || !await verifyPassword(req.body.password, account)) {
      res.status(401).json({ message: 'Invalid email or password.' });
      return;
    }

    const token = await createSession(account.id);

    res.json({
      token,
      user: publicAccount(account),
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/auth/me', async (req, res, next) => {
  try {
    const account = await getAuthenticatedAccount(req);

    if (!account) {
      res.status(401).json({ message: 'Not logged in.' });
      return;
    }

    res.json({ user: publicAccount(account) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/auth/logout', async (req, res, next) => {
  try {
    const token = getBearerToken(req);

    if (token) {
      await pool.execute('delete from creator_sessions where token = :token', { token });
    }

    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.get('/api/memorials', async (_req, res, next) => {
  try {
    const [memorials] = await pool.execute(
      'select * from memorials where published = 1 order by created_at desc',
    );
    const [eulogies] = await pool.execute(
      'select * from eulogy_entries where published = 1 order by created_at desc',
    );
    const [photos] = await pool.execute(
      'select * from memorial_photos order by position asc, created_at asc',
    );

    res.json(attachRelations(memorials, eulogies, photos));
  } catch (error) {
    next(error);
  }
});

app.get('/api/memorials/:slug', async (req, res, next) => {
  try {
    const [memorials] = await pool.execute(
      'select * from memorials where slug = :slug and published = 1 limit 1',
      { slug: req.params.slug },
    );
    const memorial = memorials[0];

    if (!memorial) {
      res.status(404).json({ message: 'Memorial not found.' });
      return;
    }

    const [eulogies] = await pool.execute(
      'select * from eulogy_entries where memorial_id = :memorialId and published = 1 order by created_at desc',
      { memorialId: memorial.id },
    );
    const [photos] = await pool.execute(
      'select * from memorial_photos where memorial_id = :memorialId order by position asc, created_at asc',
      { memorialId: memorial.id },
    );

    res.json(attachRelations([memorial], eulogies, photos)[0]);
  } catch (error) {
    next(error);
  }
});

app.post('/api/memorials', upload.fields([
  { name: 'cover_photo', maxCount: 1 },
  { name: 'gallery_photos', maxCount: 10 },
]), async (req, res, next) => {
  const uploadedFiles = [
    ...(req.files?.cover_photo || []),
    ...(req.files?.gallery_photos || []),
  ];

  if (
    !requiredField(req.body.full_name)
    || !requiredField(req.body.summary)
    || !requiredField(req.body.author_name)
    || !requiredField(req.body.story)
  ) {
    res.status(400).json({ message: 'Missing required memorial details.' });
    return;
  }

  const creatorAccount = await requireAuthenticatedAccount(req, res);
  if (!creatorAccount) {
    await removeUploadedFiles(uploadedFiles);
    return;
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const memorialId = randomUUID();
    const eulogyId = randomUUID();
    const slug = makeSlug(req.body.full_name);
    const photos = photoRowsFromFiles(req, uploadedFiles, memorialId);

    await connection.execute(
      `insert into memorials
        (
          id,
          creator_account_id,
          full_name,
          slug,
          born_on,
          died_on,
          image_url,
          summary,
          donation_mpesa,
          donation_bank,
          donation_paypal,
          published
        )
      values
        (
          :id,
          :creatorAccountId,
          :fullName,
          :slug,
          :bornOn,
          :diedOn,
          :imageUrl,
          :summary,
          :donationMpesa,
          :donationBank,
          :donationPaypal,
          1
        )`,
      {
        id: memorialId,
        creatorAccountId: creatorAccount.id,
        fullName: req.body.full_name.trim(),
        slug,
        bornOn: req.body.born_on || null,
        diedOn: req.body.died_on || null,
        imageUrl: photos[0]?.image_url || '',
        summary: req.body.summary.trim(),
        donationMpesa: optionalText(req.body.donation_mpesa),
        donationBank: optionalText(req.body.donation_bank),
        donationPaypal: optionalText(req.body.donation_paypal),
      },
    );

    await insertPhotoRows(connection, photos);

    await connection.execute(
      `insert into eulogy_entries
        (id, memorial_id, author_name, story, published)
      values
        (:id, :memorialId, :authorName, :story, 1)`,
      {
        id: eulogyId,
        memorialId,
        authorName: req.body.author_name.trim(),
        story: req.body.story.trim(),
      },
    );

    await connection.commit();
    res.status(201).json(await getMemorialById(connection, memorialId));
  } catch (error) {
    await connection.rollback();
    await removeUploadedFiles(uploadedFiles);
    next(error);
  } finally {
    connection.release();
  }
});

app.post('/api/memorials/:id/eulogies', upload.fields([
  { name: 'gallery_photos', maxCount: 10 },
]), async (req, res, next) => {
  const uploadedFiles = req.files?.gallery_photos || [];

  if (!requiredField(req.body.author_name) || !requiredField(req.body.story)) {
    res.status(400).json({ message: 'Missing required eulogy details.' });
    return;
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const memorial = await getMemorialById(connection, req.params.id);
    if (!memorial) {
      await connection.rollback();
      await removeUploadedFiles(uploadedFiles);
      res.status(404).json({ message: 'Memorial not found.' });
      return;
    }

    const [[positionRow]] = await connection.execute(
      'select coalesce(max(position), -1) + 1 as nextPosition from memorial_photos where memorial_id = :memorialId',
      { memorialId: req.params.id },
    );
    const photos = photoRowsFromFiles(req, uploadedFiles, req.params.id, positionRow.nextPosition);

    await insertPhotoRows(connection, photos);

    await connection.execute(
      `insert into eulogy_entries
        (id, memorial_id, author_name, story, published)
      values
        (:id, :memorialId, :authorName, :story, 1)`,
      {
        id: randomUUID(),
        memorialId: req.params.id,
        authorName: req.body.author_name.trim(),
        story: req.body.story.trim(),
      },
    );

    await connection.commit();
    res.status(201).json(await getMemorialById(connection, req.params.id));
  } catch (error) {
    await connection.rollback();
    await removeUploadedFiles(uploadedFiles);
    next(error);
  } finally {
    connection.release();
  }
});

app.delete('/api/memorials/:id/eulogies/:eulogyId', async (req, res, next) => {
  const connection = await pool.getConnection();

  try {
    if (!await ensureCreatorCanDelete(req, res, connection, req.params.id)) return;

    const [result] = await connection.execute(
      'delete from eulogy_entries where id = :eulogyId and memorial_id = :memorialId',
      {
        eulogyId: req.params.eulogyId,
        memorialId: req.params.id,
      },
    );

    if (result.affectedRows === 0) {
      res.status(404).json({ message: 'Eulogy not found.' });
      return;
    }

    res.status(204).end();
  } catch (error) {
    next(error);
  } finally {
    connection.release();
  }
});

app.delete('/api/memorials/:id/photos/:photoId', async (req, res, next) => {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    if (!await ensureCreatorCanDelete(req, res, connection, req.params.id)) {
      await connection.rollback();
      return;
    }

    const [[photo]] = await connection.execute(
      `select id, image_url, storage_path
        from memorial_photos
        where id = :photoId
          and memorial_id = :memorialId
        limit 1`,
      {
        photoId: req.params.photoId,
        memorialId: req.params.id,
      },
    );

    if (!photo) {
      await connection.rollback();
      res.status(404).json({ message: 'Photo not found.' });
      return;
    }

    await connection.execute(
      'delete from memorial_photos where id = :photoId and memorial_id = :memorialId',
      {
        photoId: req.params.photoId,
        memorialId: req.params.id,
      },
    );

    const [[memorial]] = await connection.execute(
      'select image_url from memorials where id = :memorialId limit 1',
      { memorialId: req.params.id },
    );

    if (memorial?.image_url === photo.image_url) {
      const [[nextPhoto]] = await connection.execute(
        `select image_url
          from memorial_photos
          where memorial_id = :memorialId
          order by position asc, created_at asc
          limit 1`,
        { memorialId: req.params.id },
      );

      await connection.execute(
        'update memorials set image_url = :imageUrl where id = :memorialId',
        {
          imageUrl: nextPhoto?.image_url || '',
          memorialId: req.params.id,
        },
      );
    }

    await connection.commit();
    await removeUploadedFiles([photo]);
    res.status(204).end();
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
});

app.delete('/api/memorials/:id', async (req, res, next) => {
  const connection = await pool.getConnection();

  try {
    if (!await ensureCreatorCanDelete(req, res, connection, req.params.id)) return;

    const [photos] = await connection.execute(
      'select storage_path from memorial_photos where memorial_id = :memorialId',
      { memorialId: req.params.id },
    );

    const [result] = await connection.execute(
      'delete from memorials where id = :memorialId',
      { memorialId: req.params.id },
    );

    if (result.affectedRows === 0) {
      res.status(404).json({ message: 'Memorial not found.' });
      return;
    }

    await removeUploadedFiles(photos);
    res.status(204).end();
  } catch (error) {
    next(error);
  } finally {
    connection.release();
  }
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ message: error.message || 'Server error.' });
});

app.listen(port, () => {
  console.log(`ZaKumbukumbu API running at http://localhost:${port}`);
});

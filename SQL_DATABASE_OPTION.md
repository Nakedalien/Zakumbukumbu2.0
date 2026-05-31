# SQL Database Option

Supabase is already a SQL database option because it uses PostgreSQL behind the scenes. The current React app can talk to Supabase directly because Supabase provides a safe browser API, Row Level Security, and Storage for uploaded images.

If by SQL you mean MySQL, MariaDB, PostgreSQL on your own server, SQL Server, or another traditional SQL database, do not connect React directly to it. Browser apps expose their code and environment variables, so a direct database username/password would be public.

## Recommended SQL Architecture

Use this structure:

React app -> Backend API -> SQL database
                 |
                 -> File storage for uploaded images

The SQL database stores memorials, eulogy entries, and photo metadata. The uploaded image files should still live in file storage, not inside SQL rows.

## MySQL Schema

A MySQL-compatible schema is included here:

`database/mysql-schema.sql`

It creates:

- `memorials`
- `eulogy_entries`
- `memorial_photos`

## API Endpoints You Would Need

Your backend should provide endpoints like:

```txt
GET    /api/memorials
GET    /api/memorials/:slug
POST   /api/memorials
POST   /api/memorials/:id/eulogies
POST   /api/memorials/:id/photos
POST   /api/uploads
```

Then the React app would call your API instead of Supabase.

## Environment Variables for a Custom SQL Backend

The React app should only receive the public API URL:

```env
VITE_API_URL=http://localhost:4000
```

Your private SQL credentials belong only in the backend server, for example:

```env
DB_HOST=localhost
DB_USER=your_database_user
DB_PASSWORD=your_database_password
DB_NAME=zakumbukumbu
```

Never put `DB_USER`, `DB_PASSWORD`, or a direct SQL connection string in the React app.
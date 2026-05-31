# ZaKumbukumbu

React/Vite frontend with a small Node/Express API and MySQL database.

## Local Setup

1. Install dependencies:

```bash
npm install
```

2. Create `server/.env` from `server/.env.example` and fill in your MySQL credentials.

3. Create `.env.local` from `.env.example`:

```env
VITE_API_URL=http://localhost:4000
```

4. Create or update the MySQL tables:

```bash
npm run setup:db
```

5. Start the API:

```bash
npm run api
```

6. In another terminal, start the frontend:

```bash
npm run dev
```

Frontend: `http://localhost:5173`

API: `http://localhost:4000`

## Production Notes

- Run `npm run build` to create the frontend build in `dist/`.
- Run `npm run start` to start the API server.
- Set `VITE_API_URL` to your deployed API URL before building the frontend.
- Keep `server/.env` private. Do not commit database passwords.
- Uploaded memorial photos are stored in `server/uploads`. In production, mount this folder as persistent storage or replace it with cloud object storage.
- Run `npm run setup:db` after deploying new database changes.

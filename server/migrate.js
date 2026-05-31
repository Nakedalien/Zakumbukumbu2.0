import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

dotenv.config({ path: new URL('./.env', import.meta.url) });

const database = process.env.DB_NAME || 'zakumbukumbu';

const connection = await mysql.createConnection({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  multipleStatements: false,
});

async function ensureColumn(tableName, columnName, definition) {
  const [rows] = await connection.execute(
    `select column_name
      from information_schema.columns
      where table_schema = ?
        and table_name = ?
        and column_name = ?
      limit 1`,
    [database, tableName, columnName],
  );

  if (rows.length === 0) {
    await connection.query(`alter table ${tableName} add column ${columnName} ${definition}`);
  }
}

try {
  await connection.query(`create database if not exists \`${database}\` character set utf8mb4 collate utf8mb4_unicode_ci`);
  await connection.query(`use \`${database}\``);

  await connection.query(`
    create table if not exists memorials (
      id char(36) primary key,
      creator_account_id char(36) null,
      full_name varchar(255) not null,
      slug varchar(255) not null,
      born_on date null,
      died_on date null,
      image_url text null,
      summary text not null,
      donation_mpesa text null,
      donation_bank text null,
      donation_paypal text null,
      published tinyint(1) not null default 1,
      created_at timestamp not null default current_timestamp,
      unique key uq_memorials_slug (slug),
      key idx_memorials_created_at (created_at),
      key idx_memorials_creator_account_id (creator_account_id)
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci
  `);

  await connection.query(`
    create table if not exists creator_accounts (
      id char(36) primary key,
      name varchar(255) not null,
      email varchar(255) not null,
      role varchar(20) not null default 'creator',
      password_hash varchar(255) not null,
      password_salt varchar(255) not null,
      created_at timestamp not null default current_timestamp,
      unique key uq_creator_accounts_email (email)
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci
  `);

  await connection.query(`
    create table if not exists creator_sessions (
      token char(64) primary key,
      account_id char(36) not null,
      created_at timestamp not null default current_timestamp,
      expires_at timestamp not null,
      key idx_creator_sessions_account_id (account_id),
      constraint fk_creator_sessions_account
        foreign key (account_id) references creator_accounts(id)
        on delete cascade
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci
  `);

  await connection.query(`
    create table if not exists eulogy_entries (
      id char(36) primary key,
      memorial_id char(36) not null,
      author_name varchar(255) not null,
      story text not null,
      published tinyint(1) not null default 1,
      created_at timestamp not null default current_timestamp,
      key idx_eulogy_entries_memorial_id (memorial_id, created_at),
      constraint fk_eulogy_entries_memorial
        foreign key (memorial_id) references memorials(id)
        on delete cascade
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci
  `);

  await connection.query(`
    create table if not exists memorial_photos (
      id char(36) primary key,
      memorial_id char(36) not null,
      image_url text not null,
      storage_path text null,
      caption varchar(255) null,
      position int not null default 0,
      created_at timestamp not null default current_timestamp,
      key idx_memorial_photos_memorial_id (memorial_id, position),
      constraint fk_memorial_photos_memorial
        foreign key (memorial_id) references memorials(id)
        on delete cascade
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci
  `);

  await ensureColumn('memorials', 'donation_mpesa', 'text null after summary');
  await ensureColumn('memorials', 'donation_bank', 'text null after donation_mpesa');
  await ensureColumn('memorials', 'donation_paypal', 'text null after donation_bank');
  await ensureColumn('memorials', 'creator_account_id', 'char(36) null after id');
  await ensureColumn('creator_accounts', 'role', "varchar(20) not null default 'creator' after email");

  console.log(`Database "${database}" is ready.`);
} finally {
  await connection.end();
}

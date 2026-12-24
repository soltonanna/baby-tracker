#!/usr/bin/env node
/**
 * Sets a new password for one account, straight in the database. For the owner of
 * the database, because the app has no "forgot password" flow yet.
 *
 *   npm run reset-password
 *
 * Asks for everything interactively and hides the secrets, so neither the
 * connection string nor the password ends up in the shell history or a file.
 * Changes only that account's password hash, and signs it out everywhere.
 */
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { passwordSchema } from '../packages/shared/dist/index.js';
import { hashPassword } from '../apps/api/dist/lib/password.js';

const { default: mongoose } = await import(
  createRequire(new URL('../apps/api/package.json', import.meta.url)).resolve('mongoose')
);

if (!process.stdin.isTTY) {
  console.error('Run this in a terminal: it asks questions.');
  process.exit(1);
}

let hidden = false;
const output = new Writable({
  write(chunk, encoding, done) {
    if (!hidden) process.stdout.write(chunk, encoding);
    done();
  },
});
const terminal = createInterface({ input: process.stdin, output, terminal: true });
terminal.on('SIGINT', () => {
  console.log('\nStopped. Nothing was changed.');
  process.exit(130);
});

const ask = async (question) => (await terminal.question(question)).trim();

async function askHidden(question) {
  process.stdout.write(question);
  hidden = true;
  try {
    return await terminal.question('');
  } finally {
    hidden = false;
    process.stdout.write('\n');
  }
}

async function run() {
  const uri = (await askHidden('MongoDB connection string (hidden): ')).trim();
  if (!/^mongodb(\+srv)?:\/\//.test(uri)) {
    throw new Error('That is not a MongoDB connection string.');
  }
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 15_000 });
  } catch (error) {
    // Only the kind of error: the message can repeat parts of the string.
    throw new Error(`Could not connect to the database (${error.name}).`, { cause: error });
  }

  const { db } = mongoose.connection;
  const users = db.collection('users');
  const accounts = await users
    .find({}, { projection: { email: 1, displayName: 1, createdAt: 1 } })
    .sort({ createdAt: 1 })
    .toArray();
  if (accounts.length === 0) {
    throw new Error(
      `The database "${db.databaseName}" has no accounts. Does the string name the right one?`,
    );
  }

  console.log(`\nAccounts in "${db.databaseName}":`);
  for (const { email, displayName, createdAt } of accounts) {
    console.log(`  ${email}  (${displayName}, since ${createdAt?.toISOString().slice(0, 10)})`);
  }

  console.log();
  const email = (await ask('Email of the account to change: ')).toLowerCase();
  const account = accounts.find((candidate) => candidate.email === email);
  if (!account) {
    throw new Error('No account has that email.');
  }

  const password = await askHidden('New password (hidden): ');
  const parsed = passwordSchema.safeParse(password);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0].message);
  }
  if ((await askHidden('New password again (hidden): ')) !== password) {
    throw new Error('The two passwords are different.');
  }
  if ((await ask(`Change the password of ${email}? Type yes: `)).toLowerCase() !== 'yes') {
    throw new Error('Not confirmed.');
  }

  const now = new Date();
  const { matchedCount } = await users.updateOne(
    { _id: account._id },
    { $set: { passwordHash: await hashPassword(parsed.data), updatedAt: now } },
  );
  if (matchedCount !== 1) {
    throw new Error('The account no longer exists.');
  }
  console.log('\nDone: the password is changed.');

  await db
    .collection('refreshtokens')
    .updateMany(
      { userId: account._id, revokedAt: null },
      { $set: { revokedAt: now, revokedReason: 'password_changed' } },
    );
  console.log('The account is signed out on every device. Sign in with the new password.');
}

try {
  await run();
} catch (error) {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
} finally {
  terminal.close();
  await mongoose.disconnect();
}

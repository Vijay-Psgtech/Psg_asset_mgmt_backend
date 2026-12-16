import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

let memoryServer;

export async function connect(uri) {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  let connectionUri = uri;
  if (!uri) {
    memoryServer = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    connectionUri = memoryServer.getUri();
  }

  await mongoose.connect(connectionUri);
  return mongoose.connection;
}

export async function clearDatabase() {
  if (mongoose.connection.readyState !== 1) {
    throw new Error('Cannot clear the test database before connecting');
  }

  const collections = Object.values(mongoose.connection.collections);
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
}

export async function disconnect() {
  try {
    await mongoose.disconnect();
  } finally {
    if (memoryServer) {
      await memoryServer.stop();
      memoryServer = undefined;
    }
  }
}

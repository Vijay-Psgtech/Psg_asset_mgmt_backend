const {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} = require('@aws-sdk/client-s3');

let client;
let clientFingerprint;

function isConfigured(env = process.env) {
  return Boolean(env.OBJECT_STORAGE_BUCKET);
}

function storageBucket(env = process.env) {
  if (!env.OBJECT_STORAGE_BUCKET) throw new Error('OBJECT_STORAGE_BUCKET is required for object storage');
  if ((env.OBJECT_STORAGE_ACCESS_KEY_ID && !env.OBJECT_STORAGE_SECRET_ACCESS_KEY)
    || (!env.OBJECT_STORAGE_ACCESS_KEY_ID && env.OBJECT_STORAGE_SECRET_ACCESS_KEY)) {
    throw new Error('OBJECT_STORAGE_ACCESS_KEY_ID and OBJECT_STORAGE_SECRET_ACCESS_KEY must be configured together');
  }
  return env.OBJECT_STORAGE_BUCKET;
}

function validateConfiguration(env = process.env) {
  storageBucket(env);
}

function getClient(env = process.env) {
  storageBucket(env);
  const fingerprint = [
    env.OBJECT_STORAGE_ENDPOINT || '',
    env.OBJECT_STORAGE_REGION || 'us-east-1',
    env.OBJECT_STORAGE_ACCESS_KEY_ID || '',
    env.OBJECT_STORAGE_SECRET_ACCESS_KEY || '',
    env.OBJECT_STORAGE_FORCE_PATH_STYLE || '',
  ].join('|');
  if (!client || fingerprint !== clientFingerprint) {
    client?.destroy();
    const config = {
      region: env.OBJECT_STORAGE_REGION || 'us-east-1',
      forcePathStyle: env.OBJECT_STORAGE_FORCE_PATH_STYLE === 'true' || Boolean(env.OBJECT_STORAGE_ENDPOINT),
    };
    if (env.OBJECT_STORAGE_ENDPOINT) config.endpoint = env.OBJECT_STORAGE_ENDPOINT;
    if (env.OBJECT_STORAGE_ACCESS_KEY_ID) {
      config.credentials = {
        accessKeyId: env.OBJECT_STORAGE_ACCESS_KEY_ID,
        secretAccessKey: env.OBJECT_STORAGE_SECRET_ACCESS_KEY,
      };
    }
    client = new S3Client(config);
    clientFingerprint = fingerprint;
  }
  return client;
}

function objectKeyForEnv(env, ...parts) {
  const prefix = env.OBJECT_STORAGE_PREFIX || '';
  const segments = [prefix, ...parts].flatMap((part) => String(part || '').split('/')).filter(Boolean);
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    throw new Error('Object storage key contains an invalid path segment');
  }
  return segments.join('/');
}

function objectKey(...parts) {
  return objectKeyForEnv(process.env, ...parts);
}

async function putObject({ key, body, contentType, env = process.env }) {
  const bucket = storageBucket(env);
  await getClient(env).send(new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: body,
    ...(contentType ? { ContentType: contentType } : {}),
  }));
}

async function getObjectBuffer(key, env = process.env) {
  const response = await getClient(env).send(new GetObjectCommand({
    Bucket: storageBucket(env),
    Key: key,
  }));
  if (!response.Body) throw new Error('Object storage returned an empty response body');
  if (typeof response.Body.transformToByteArray === 'function') {
    return Buffer.from(await response.Body.transformToByteArray());
  }
  const chunks = [];
  for await (const chunk of response.Body) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

async function deleteObject(key, env = process.env) {
  await getClient(env).send(new DeleteObjectCommand({
    Bucket: storageBucket(env),
    Key: key,
  }));
}

async function listObjects(prefix, env = process.env) {
  const s3 = getClient(env);
  const bucket = storageBucket(env);
  const objects = [];
  let continuationToken;
  do {
    const response = await s3.send(new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: prefix,
      ...(continuationToken ? { ContinuationToken: continuationToken } : {}),
    }));
    objects.push(...(response.Contents || []));
    continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
  } while (continuationToken);
  return objects;
}

module.exports = {
  isConfigured,
  validateConfiguration,
  objectKey,
  objectKeyForEnv,
  putObject,
  getObjectBuffer,
  deleteObject,
  listObjects,
};

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.trim().length < 16) {
    throw new Error(
      'JWT_SECRET must be set in backend/.env to a string of at least 16 characters.',
    );
  }
  return secret.trim();
}

function assertJwtConfigured() {
  getJwtSecret();
}

module.exports = { getJwtSecret, assertJwtConfigured };

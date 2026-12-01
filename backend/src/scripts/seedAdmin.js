// Pre-seed Admin account as specified in 00-overview.md and 01-account.md
require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });
const mongoose = require('mongoose');
const User = require('../models/User');

const seedAdmin = async () => {
  try {
    const mongoUri = process.env.MONGODB_URI;
    if (!mongoUri) {
      console.error('MONGODB_URI is not defined in .env');
      process.exit(1);
    }

    await mongoose.connect(mongoUri);
    console.log('[Seed] Connected to MongoDB Atlas');

    const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    const adminPassword = process.env.ADMIN_PASSWORD || '';
    if (!adminEmail || !adminPassword) {
      console.error('ADMIN_EMAIL and ADMIN_PASSWORD must be set in backend/.env');
      process.exit(1);
    }
    if (
      adminPassword.length < 8 ||
      !/[A-Za-z]/.test(adminPassword) ||
      !/\d/.test(adminPassword)
    ) {
      console.error(
        'ADMIN_PASSWORD is too weak. Use at least 8 characters, including a letter and a number.',
      );
      process.exit(1);
    }

    const existingAdmin = await User.findOne({ email: adminEmail });
    if (existingAdmin) {
      console.log(`[Seed] Admin account (${adminEmail}) already exists. Role: ${existingAdmin.role}`);
    } else {
      await User.create({
        fullName: 'System Administrator',
        email: adminEmail,
        password: adminPassword,
        role: 'Admin',
        isSuspended: false,
      });
      console.log(`[Seed] Admin account created successfully! Email: ${adminEmail}`);
    }

    // Seed Demo Owner account for verified prototype and demonstration authentication
    const ownerEmail = (process.env.DEMO_OWNER_EMAIL || 'demo.owner@docsphere.ai').trim().toLowerCase();
    const ownerPassword = process.env.DEMO_OWNER_PASSWORD || 'Owner@DocSphere2026';
    const existingOwner = await User.findOne({ email: ownerEmail });
    if (existingOwner) {
      console.log(`[Seed] Demo Owner account (${ownerEmail}) already exists. Role: ${existingOwner.role}`);
    } else {
      await User.create({
        fullName: 'Avery Rahman',
        email: ownerEmail,
        password: ownerPassword,
        role: 'Owner',
        isSuspended: false,
      });
      console.log(`[Seed] Demo Owner account created successfully! Email: ${ownerEmail}`);
    }

    await mongoose.disconnect();
    console.log('[Seed] Disconnected from MongoDB Atlas');
    process.exit(0);
  } catch (error) {
    console.error(`[Seed Error] ${error.message}`);
    process.exit(1);
  }
};

seedAdmin();

import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';

async function wipeAllToZero() {
  const uri = process.env.MongoUri || process.env.MONGODB_URI;
  await mongoose.connect(uri);

  const collectionsToZero = [
    'warehouses',
    'products',
    'batches',
    'stockbalances',
    'stockmovements',
    'vendors',
    'pricelists',
    'distributionorders',
    'deliverychallans',
    'invoices',
    'payments',
    'paymentallocations',
    'ledgerentries',
    'returns',
    'creditnotes',
    'counters',
    'auditlogs',
    'idempotencykeys',
    'categories'
  ];

  console.log('Wiping all dummy/business data to ZERO...');
  for (const name of collectionsToZero) {
    const res = await mongoose.connection.db.collection(name).deleteMany({});
    console.log(`  ${name}: deleted ${res.deletedCount}`);
  }

  console.log('\nVerifying remaining counts:');
  const cols = await mongoose.connection.db.listCollections().toArray();
  for (const col of cols) {
    const count = await mongoose.connection.db.collection(col.name).countDocuments();
    console.log(`  ${col.name}: ${count}`);
  }

  process.exit(0);
}

wipeAllToZero().catch((err) => {
  console.error(err);
  process.exit(1);
});

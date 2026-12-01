import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';

async function inspectAll() {
  await mongoose.connect(process.env.MongoUri || process.env.MONGODB_URI);
  const cols = await mongoose.connection.db.listCollections().toArray();
  for (const col of cols) {
    const count = await mongoose.connection.db.collection(col.name).countDocuments();
    console.log(`${col.name}: ${count}`);
  }
  const users = await mongoose.connection.db.collection('users').find({}, { projection: { email: 1, name: 1, role: 1 } }).toArray();
  console.log('Users:', users);
  process.exit(0);
}
inspectAll();

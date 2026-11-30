import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { Warehouse } from '../models/Warehouse.js';
import { Product } from '../models/Product.js';
import { Vendor } from '../models/Vendor.js';

async function listAll() {
  await mongoose.connect(process.env.MongoUri);
  console.log("=== WAREHOUSES ===");
  const whs = await Warehouse.find();
  console.log(whs.map(w => ({ id: w._id, name: w.name, code: w.code })));

  console.log("=== PRODUCTS ===");
  const prods = await Product.find();
  console.log(prods.map(p => ({ id: p._id, name: p.name, sku: p.sku })));

  console.log("=== CUSTOMERS ===");
  const vends = await Vendor.find();
  console.log(vends.map(v => ({ id: v._id, name: v.name, code: v.code })));

  process.exit(0);
}
listAll();

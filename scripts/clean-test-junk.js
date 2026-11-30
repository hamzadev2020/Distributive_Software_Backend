import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { Warehouse } from '../models/Warehouse.js';
import { Product } from '../models/Product.js';
import { StockBalance } from '../models/StockBalance.js';
import { DistributionOrder } from '../models/DistributionOrder.js';

async function cleanupTestJunk() {
  await mongoose.connect(process.env.MongoUri);
  console.log("Cleaning test junk...");

  // Delete test warehouses
  const delWh = await Warehouse.deleteMany({
    $or: [
      { name: /^Test Warehouse/i },
      { code: /^WH-TEST/i }
    ]
  });
  console.log("Deleted test warehouses:", delWh.deletedCount);

  // Delete test products
  const delProd = await Product.deleteMany({
    $or: [
      { name: /^Test Product/i },
      { sku: /^SKU-TEST/i }
    ]
  });
  console.log("Deleted test products:", delProd.deletedCount);

  // Delete orphaned or test stock balances
  const delStock = await StockBalance.deleteMany({
    $or: [
      { warehouseId: null },
      { productId: null }
    ]
  });
  console.log("Deleted invalid stock balances:", delStock.deletedCount);

  // Delete test order DO-2026-11-0018 which was created with test product
  const delOrd = await DistributionOrder.deleteOne({ orderNumber: 'DO-2026-11-0018' });
  console.log("Deleted test order 18:", delOrd.deletedCount);

  console.log("Cleanup complete!");
  process.exit(0);
}

cleanupTestJunk().catch(console.error);

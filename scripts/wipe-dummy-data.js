import mongoose from 'mongoose';
import dotenv from 'dotenv';
dotenv.config();

import { Warehouse } from '../models/Warehouse.js';
import { Product } from '../models/Product.js';
import { Batch } from '../models/Batch.js';
import { StockBalance } from '../models/StockBalance.js';
import { StockMovement } from '../models/StockMovement.js';
import { DistributionOrder } from '../models/DistributionOrder.js';
import { DeliveryChallan } from '../models/DeliveryChallan.js';
import { Invoice } from '../models/Invoice.js';
import { Payment } from '../models/Payment.js';
import { PaymentAllocation } from '../models/PaymentAllocation.js';
import { LedgerEntry } from '../models/LedgerEntry.js';
import { Return } from '../models/Return.js';
import { CreditNote } from '../models/CreditNote.js';
import { Counter } from '../models/Counter.js';
import { Vendor } from '../models/Vendor.js';
import { AuditLog } from '../models/AuditLog.js';

async function wipeAndReset() {
  const uri = process.env.MongoUri || process.env.MONGODB_URI;
  console.log('Connecting to MongoDB...');
  await mongoose.connect(uri);

  console.log('Wiping all transaction history (orders, challans, invoices, payments, returns, ledgers)...');
  await StockMovement.collection.deleteMany({});
  await LedgerEntry.collection.deleteMany({});
  await AuditLog.collection.deleteMany({});
  await PaymentAllocation.deleteMany({});
  await Payment.deleteMany({});
  await CreditNote.deleteMany({});
  await Return.deleteMany({});
  await Invoice.deleteMany({});
  await DeliveryChallan.deleteMany({});
  await DistributionOrder.deleteMany({});
  await StockBalance.deleteMany({});
  await Batch.deleteMany({});
  await Counter.deleteMany({});

  console.log('Wiping all test warehouses and test products...');
  await Warehouse.deleteMany({
    $or: [
      { name: /^Test Warehouse/i },
      { code: /^WH-TEST/i }
    ]
  });
  await Product.deleteMany({
    $or: [
      { name: /^Test Product/i },
      { sku: /^SKU-TEST/i }
    ]
  });

  // Ensure primary Warehouse exists
  let mainWarehouse = await Warehouse.findOne({ code: 'WH-HARIPUR-01' });
  if (!mainWarehouse) {
    mainWarehouse = await Warehouse.create({
      code: 'WH-HARIPUR-01',
      name: 'RZ Pharma Main Depot (Haripur)',
      address: 'Baldher Road, Haripur, KPK',
      isActive: true
    });
  }

  // Ensure clean primary Product exists
  let sayxone = await Product.findOne({ sku: 'SAYX-1G' });
  if (!sayxone) {
    sayxone = await Product.create({
      sku: 'SAYX-1G',
      name: 'SAYXONE 1G INJECTION',
      description: 'Ceftriaxone 1g IV/IM Injection',
      baseUnit: 'vial',
      cartonSize: 10,
      salePricePaisa: 12000, // 120 PKR
      costPricePaisa: 10000, // 100 PKR
      taxRatePercent: 100, // 1%
      trackBatch: true,
      trackExpiry: true,
      reorderLevel: 20,
      isActive: true
    });
  }

  // Ensure primary Batch exists
  let batch = await Batch.findOne({ productId: sayxone._id, batchNumber: 'J-293' });
  if (!batch) {
    batch = await Batch.create({
      productId: sayxone._id,
      batchNumber: 'J-293',
      expiryDate: new Date('2027-12-31'),
      notes: 'Primary Company Stock'
    });
  }

  // Clean stock balance for sayxone (100 units on hand)
  await StockBalance.create({
    productId: sayxone._id,
    warehouseId: mainWarehouse._id,
    batchId: batch._id,
    onHand: 100,
    reserved: 0,
    available: 100,
    inTransit: 0,
    quarantined: 0,
    weightedAvgCostPaisa: 10000
  });

  // Ensure primary Customer exists
  let saleem = await Vendor.findOne({ code: '701' });
  if (!saleem) {
    await Vendor.create({
      code: '701',
      name: 'SALEEM MEDICAL STORE DONALI HURIPUR',
      contactPerson: 'Muhammad Saleem',
      phone: '0336-7388274',
      address: {
        street: 'Main Bazar',
        city: 'Donali Haripur',
        province: 'KPK'
      },
      isActive: true
    });
  }

  console.log('All dummy data successfully wiped and database reset cleanly!');
  process.exit(0);
}

wipeAndReset().catch(console.error);

import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import '../models/Product.js';
import '../models/Warehouse.js';
import '../models/Vendor.js';
import { DistributionOrder } from '../models/DistributionOrder.js';

async function check() {
  await mongoose.connect(process.env.MongoUri);
  const o = await DistributionOrder.findOne({ orderNumber: "DO-2026-11-0018" }).populate("items.productId").populate("warehouseId");
  console.log("Order 18:", {
    orderNumber: o?.orderNumber,
    warehouse: o?.warehouseId?.name,
    warehouseId: o?.warehouseId?._id,
    items: o?.items?.map(i => ({
      product: i.productId?.name,
      productId: i.productId?._id,
      quantity: i.quantity
    }))
  });

  const orders = await DistributionOrder.find().populate("items.productId").populate("warehouseId");
  orders.forEach(ord => {
    console.log(`Order ${ord.orderNumber}: WH=${ord.warehouseId?.name} Items:`, ord.items.map(i => `${i.productId?.name} (${i.quantity})`));
  });

  process.exit(0);
}
check();

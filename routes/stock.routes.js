import express from 'express';
import { StockBalance } from '../models/StockBalance.js';
import { Batch } from '../models/Batch.js';
import { StockService } from '../services/stock.service.js';
import { requireAuth } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { requireIdempotency } from '../middleware/idempotency.js';
import { ROLES } from '../config/constants.js';

const router = express.Router();

// List balances
router.get('/balances', requireAuth, async (req, res, next) => {
  try {
    const { productId, warehouseId } = req.query;
    const filter = {};
    if (productId) filter.productId = productId;
    if (warehouseId) filter.warehouseId = warehouseId;

    const balances = await StockBalance.find(filter)
      .populate('productId', 'sku name baseUnit')
      .populate('warehouseId', 'code name')
      .populate('batchId', 'batchNumber expiryDate');

    res.json({ success: true, data: balances });
  } catch (err) {
    next(err);
  }
});

// Goods receipt (Stock-In)
router.post('/goods-receipt', requireAuth, requireRole(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.WAREHOUSE_STAFF), requireIdempotency, async (req, res, next) => {
  try {
    let { productId, warehouseId, batchId, batchNumber, expiryDate, quantity, unitCostPaisa, reason } = req.body;
    
    // If batchNumber provided, find or create the Batch record
    if (!batchId && batchNumber && String(batchNumber).trim() !== '') {
      const cleanBatch = String(batchNumber).trim().toUpperCase();
      let batch = await Batch.findOne({ productId, batchNumber: cleanBatch });
      if (!batch) {
        batch = new Batch({
          productId,
          batchNumber: cleanBatch,
          expiryDate: expiryDate ? new Date(expiryDate) : new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
        });
        await batch.save();
      }
      batchId = batch._id;
    }

    const result = await StockService.receiveStock({
      productId,
      warehouseId,
      batchId: batchId || null,
      quantity,
      unitCostPaisa,
      reason,
      actorId: req.user._id
    });
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

// Transfer stock
router.post('/transfer', requireAuth, requireRole(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.WAREHOUSE_STAFF), requireIdempotency, async (req, res, next) => {
  try {
    const { productId, fromWarehouseId, toWarehouseId, batchId, quantity, reason } = req.body;
    const result = await StockService.transferStock({
      productId,
      fromWarehouseId,
      toWarehouseId,
      batchId,
      quantity,
      reason,
      actorId: req.user._id
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

// Reconciliation check
router.get('/reconcile', requireAuth, requireRole(ROLES.SUPER_ADMIN, ROLES.ADMIN), async (req, res, next) => {
  try {
    const { productId, warehouseId, batchId } = req.query;
    if (!productId || !warehouseId) {
      return res.status(400).json({ success: false, error: { message: 'productId and warehouseId are required' } });
    }
    const result = await StockService.reconcileStock(productId, warehouseId, batchId);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

// Edit stock balance
router.put('/balances/:id', requireAuth, requireRole(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.WAREHOUSE_STAFF), async (req, res, next) => {
  try {
    const balance = await StockBalance.findById(req.params.id);
    if (!balance) return res.status(404).json({ success: false, error: { message: 'Stock balance not found' } });
    
    const { onHand, batchNumber, expiryDate } = req.body;
    if (onHand !== undefined) {
      balance.onHand = Math.max(0, Number(onHand));
      balance.available = Math.max(0, balance.onHand - (balance.reserved || 0));
    }
    await balance.save();

    if (balance.batchId && (batchNumber || expiryDate)) {
      const batch = await Batch.findById(balance.batchId);
      if (batch) {
        if (batchNumber) batch.batchNumber = String(batchNumber).trim().toUpperCase();
        if (expiryDate) batch.expiryDate = new Date(expiryDate);
        await batch.save();
      }
    }

    res.json({ success: true, data: balance });
  } catch (err) {
    next(err);
  }
});

// Delete stock balance
router.delete('/balances/:id', requireAuth, requireRole(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.WAREHOUSE_STAFF), async (req, res, next) => {
  try {
    const balance = await StockBalance.findById(req.params.id);
    if (!balance) return res.status(404).json({ success: false, error: { message: 'Stock balance not found' } });
    if (balance.reserved > 0) {
      return res.status(400).json({ success: false, error: { message: 'Cannot delete stock balance with active reservations' } });
    }
    await StockBalance.findByIdAndDelete(req.params.id);
    res.json({ success: true, message: 'Stock balance deleted successfully' });
  } catch (err) {
    next(err);
  }
});

export default router;

import mongoose from 'mongoose';
import { DistributionOrder } from '../models/DistributionOrder.js';
import { DeliveryChallan } from '../models/DeliveryChallan.js';
import { Invoice } from '../models/Invoice.js';
import { Product } from '../models/Product.js';
import { Batch } from '../models/Batch.js';
import { Vendor } from '../models/Vendor.js';
import { StockBalance } from '../models/StockBalance.js';
import { StockMovement } from '../models/StockMovement.js';
import { LedgerEntry } from '../models/LedgerEntry.js';
import { StockService } from './stock.service.js';
import { CounterService } from './counter.service.js';
import { ORDER_STATUS, DOCUMENT_STATUS, PAYMENT_STATUS, SOURCE_DOC_TYPES, STOCK_MOVEMENT_TYPES } from '../config/constants.js';
import { ValidationError, NotFoundError, StateTransitionError } from '../utils/errors.js';

export class DispatchService {
  /**
   * Dispatch Order (Creates Delivery Challan and Draft Invoice)
   * BR5: Moves stock to inTransit, creates numbered delivery challan
   * BR7: Drafts invoice per dispatch
   */
  static async dispatchOrder(orderId, {
    transporterName = '',
    vehicleNumber = '',
    driverName = '',
    driverPhone = '',
    actorId = null,
    session = null
  }) {
    const order = await DistributionOrder.findById(orderId).session(session);
    if (!order) throw new NotFoundError('DistributionOrder', orderId);

    if (![ORDER_STATUS.ALLOCATED, ORDER_STATUS.PARTIALLY_DISPATCHED].includes(order.status)) {
      throw new StateTransitionError('DistributionOrder', order.status, ORDER_STATUS.DISPATCHED);
    }

    const challanNumber = await CounterService.getNextNumber('DC', session);
    const challanItems = [];
    const invoiceItems = [];

    let subtotalPaisa = 0;
    let taxTotalPaisa = 0;

    for (const item of order.items) {
      const remainingToDispatch = item.allocatedQty - item.dispatchedQty;
      if (remainingToDispatch <= 0) continue;

      const product = await Product.findById(item.productId).session(session);

      // Move stock: onHand--, reserved--, inTransit++
      await StockService.dispatchStock({
        productId: item.productId,
        warehouseId: order.warehouseId,
        batchId: item.batchId,
        quantity: remainingToDispatch,
        sourceDocumentType: SOURCE_DOC_TYPES.DELIVERY_CHALLAN,
        actorId,
        costPaisaPerUnit: product ? product.costPricePaisa : 0,
        reason: `Dispatch for order ${order.orderNumber}`,
        session
      });

      item.dispatchedQty += remainingToDispatch;

      challanItems.push({
        productId: item.productId,
        batchId: item.batchId,
        dispatchedQty: remainingToDispatch,
        deliveredQty: 0
      });

      // Prepare invoice item with batch number & 1% default tax
      const lineNetPaisa = Math.round((remainingToDispatch / item.quantity) * item.lineNetPaisa);
      // Auto-calculate 1% tax (100 basis points)
      const taxRateBasisPoints = item.taxRateBasisPoints || 100;
      const lineTaxPaisa = Math.round((lineNetPaisa * taxRateBasisPoints) / 10000);
      const lineTotalPaisa = lineNetPaisa + lineTaxPaisa;

      subtotalPaisa += lineNetPaisa;
      taxTotalPaisa += lineTaxPaisa;

      let batchNumber = item.batchNumber || null;
      if (!batchNumber && item.batchId) {
        const batch = await Batch.findById(item.batchId).session(session);
        if (batch) batchNumber = batch.batchNumber;
      }
      if (!batchNumber) {
        const anyBatch = await Batch.findOne({ productId: item.productId }).sort({ createdAt: -1 }).session(session);
        if (anyBatch) batchNumber = anyBatch.batchNumber;
      }

      invoiceItems.push({
        productId: item.productId,
        sku: product ? product.sku : 'UNKNOWN',
        productName: product ? product.name : 'Unknown Product',
        batchNumber: batchNumber || '—',
        quantity: remainingToDispatch,
        unitPricePaisa: item.unitPricePaisa,
        discountPercent: item.discountPercent || 0,
        discountFlatPaisa: item.discountFlatPaisa || 0,
        taxRateBasisPoints,
        lineNetPaisa,
        lineTaxPaisa,
        lineTotalPaisa,
        cogsPaisaPerUnit: product ? product.costPricePaisa : 0
      });
    }

    if (challanItems.length === 0) {
      throw new ValidationError('No remaining allocated items to dispatch');
    }

    // Create Delivery Challan
    const challan = new DeliveryChallan({
      challanNumber,
      distributionOrderId: order._id,
      vendorId: order.vendorId,
      warehouseId: order.warehouseId,
      items: challanItems,
      transporterName,
      vehicleNumber,
      driverName,
      driverPhone,
      dispatchDate: new Date(),
      status: 'DISPATCHED',
      createdBy: actorId
    });
    await challan.save({ session });

    // Update order status
    const allDispatched = order.items.every(i => i.dispatchedQty === i.quantity);
    order.status = allDispatched ? ORDER_STATUS.DISPATCHED : ORDER_STATUS.PARTIALLY_DISPATCHED;
    await order.save({ session });

    // Create Draft Invoice for this dispatch
    const vendor = await Vendor.findById(order.vendorId).session(session);
    const draftInvoiceNumber = await CounterService.getNextNumber('INV', session);
    const grandTotalPaisa = subtotalPaisa + taxTotalPaisa;

    const invoice = new Invoice({
      invoiceNumber: draftInvoiceNumber,
      distributionOrderId: order._id,
      deliveryChallanId: challan._id,
      vendorId: order.vendorId,
      documentStatus: DOCUMENT_STATUS.DRAFT,
      paymentStatus: PAYMENT_STATUS.UNPAID,
      vendorSnapshot: {
        code: vendor ? vendor.code : '',
        name: vendor ? vendor.name : '',
        ntn: vendor ? vendor.ntn : '',
        salesTaxReg: vendor ? vendor.salesTaxRegistration : '',
        address: vendor ? vendor.address : {}
      },
      items: invoiceItems,
      subtotalPaisa,
      discountTotalPaisa: 0,
      taxTotalPaisa,
      grandTotalPaisa,
      paidPaisa: 0,
      outstandingPaisa: grandTotalPaisa,
      createdBy: actorId
    });
    await invoice.save({ session });

    return { challan, invoice, order };
  }

  /**
   * Confirm Delivery (partial or full)
   * Clears items from inTransit
   */
  static async confirmDelivery(challanId, {
    lineDeliveries = [], // optional array of { productId, deliveredQty }
    deliveryDate = new Date(),
    receiverName = '',
    proofAttachmentId = null,
    actorId = null,
    session = null
  }) {
    const challan = await DeliveryChallan.findById(challanId).session(session);
    if (!challan) throw new NotFoundError('DeliveryChallan', challanId);

    const order = await DistributionOrder.findById(challan.distributionOrderId).session(session);
    if (!order) throw new NotFoundError('DistributionOrder', challan.distributionOrderId);

    for (const item of challan.items) {
      let qtyToDeliver = item.dispatchedQty - item.deliveredQty;
      if (lineDeliveries.length > 0) {
        const spec = lineDeliveries.find(d => d.productId.toString() === item.productId.toString());
        if (spec) qtyToDeliver = spec.deliveredQty;
      }

      if (qtyToDeliver <= 0) continue;

      // Clear from inTransit
      await StockService.confirmDelivery({
        productId: item.productId,
        warehouseId: challan.warehouseId,
        batchId: item.batchId,
        quantity: qtyToDeliver,
        sourceDocumentType: SOURCE_DOC_TYPES.DELIVERY_CHALLAN,
        sourceDocumentId: challan._id,
        actorId,
        reason: `Delivery confirmation for challan ${challan.challanNumber}`,
        session
      });

      item.deliveredQty += qtyToDeliver;
      item.deliveryDate = deliveryDate;
      item.receiverName = receiverName;
      if (proofAttachmentId) item.proofImageAttachmentId = proofAttachmentId;

      // Update linked order line
      const orderItem = order.items.find(i => i.productId.toString() === item.productId.toString());
      if (orderItem) {
        orderItem.deliveredQty += qtyToDeliver;
      }
    }

    const allDelivered = challan.items.every(i => i.deliveredQty === i.dispatchedQty);
    challan.status = allDelivered ? 'DELIVERED' : 'PARTIALLY_DELIVERED';
    await challan.save({ session });

    const allOrderDelivered = order.items.every(i => i.deliveredQty === i.quantity);
    order.status = allOrderDelivered ? ORDER_STATUS.DELIVERED : ORDER_STATUS.PARTIALLY_DELIVERED;
    await order.save({ session });

    return { challan, order };
  }

  /**
   * Delete / Cancel Delivery Challan
   * Restores stock from inTransit back to warehouse onHand (+ reserved for re-dispatch),
   * reverts order status to ALLOCATED, and cleans linked draft/unpaid invoice.
   */
  static async deleteChallan(challanId, { session = null } = {}) {
    const challan = await DeliveryChallan.findById(challanId).session(session);
    if (!challan) throw new NotFoundError('DeliveryChallan', challanId);

    // Block deletion only if linked invoice is already ISSUED and has payments applied
    const linkedInvoice = await Invoice.findOne({ deliveryChallanId: challan._id }).session(session);
    if (linkedInvoice && linkedInvoice.documentStatus === DOCUMENT_STATUS.ISSUED && linkedInvoice.paidPaisa > 0) {
      throw new ValidationError(
        `Cannot delete challan ${challan.challanNumber}: linked invoice ${linkedInvoice.invoiceNumber} already has payments recorded. Delete the payment/invoice first.`
      );
    }

    const linkedOrder = challan.distributionOrderId
      ? await DistributionOrder.findById(challan.distributionOrderId).session(session)
      : null;

    for (const item of challan.items) {
      const dispatchedQty = item.dispatchedQty || 0;
      const deliveredQty = item.deliveredQty || 0;
      const remainingInTransit = Math.max(0, dispatchedQty - deliveredQty);
      const restoreTotal = dispatchedQty;

      if (restoreTotal > 0) {
        await StockService.ensureBalanceRecord(item.productId, challan.warehouseId, item.batchId, session);
        await StockBalance.findOneAndUpdate(
          { productId: item.productId, warehouseId: challan.warehouseId, batchId: item.batchId || null },
          {
            $inc: {
              onHand: restoreTotal,
              reserved: linkedOrder ? restoreTotal : 0,
              inTransit: -remainingInTransit
            }
          },
          { session }
        );

        const movement = new StockMovement({
          type: STOCK_MOVEMENT_TYPES.ADJUSTMENT,
          productId: item.productId,
          warehouseId: challan.warehouseId,
          batchId: item.batchId || null,
          quantityOnHand: restoreTotal,
          quantityReserved: linkedOrder ? restoreTotal : 0,
          quantityInTransit: -remainingInTransit,
          quantityQuarantined: 0,
          sourceDocumentType: SOURCE_DOC_TYPES.DELIVERY_CHALLAN,
          sourceDocumentId: challan._id,
          reason: `Challan ${challan.challanNumber} deleted & stock restored`
        });
        await movement.save({ session });
      }
    }

    // Revert distribution order status back to ALLOCATED so user can re-dispatch or delete order
    if (linkedOrder) {
      for (const item of linkedOrder.items) {
        item.dispatchedQty = 0;
        item.deliveredQty = 0;
      }
      linkedOrder.status = ORDER_STATUS.ALLOCATED;
      await linkedOrder.save({ session });
    }

    // Clean linked invoice (draft or unpaid issued)
    if (linkedInvoice) {
      await LedgerEntry.collection.deleteMany({ sourceDocumentId: linkedInvoice._id });
      await Invoice.findByIdAndDelete(linkedInvoice._id).session(session);
    }

    await DeliveryChallan.findByIdAndDelete(challanId).session(session);
    return { success: true };
  }

  /**
   * Update Delivery Challan info (transporter, vehicle, driver)
   */
  static async updateChallan(challanId, updates, { session = null } = {}) {
    const challan = await DeliveryChallan.findById(challanId).session(session);
    if (!challan) throw new NotFoundError('DeliveryChallan', challanId);

    if (updates.transporterName !== undefined) challan.transporterName = updates.transporterName;
    if (updates.vehicleNumber !== undefined) challan.vehicleNumber = updates.vehicleNumber;
    if (updates.driverName !== undefined) challan.driverName = updates.driverName;
    if (updates.driverPhone !== undefined) challan.driverPhone = updates.driverPhone;

    await challan.save({ session });
    return challan;
  }
}

// services/channels/bridgeWire.ts
// Wire format for file attachments crossing the hosted↔device SSE bridge.
// Both halves live in this ONE module so they can never drift apart:
//   - toWireDelivery: hosted side (routes/channels/bridge.ts) — converts the
//     attachment Buffer to base64 before JSON.stringify hits it. Without
//     this, stringify flattens the Buffer into {type:'Buffer',data:[...]}
//     (~4x the bytes) and the device can never use it.
//   - reviveFileAttachment: device side (bridgeConsumer.ts) — rebuilds the
//     Buffer from bufferBase64. Also accepts the old flattened-Buffer shape
//     so a mid-deploy old hosted never drops media.

import type { ChannelMessage } from '../../types/channel.js';
import type { BridgedChannelMessage } from './bridgeQueue.js';

export const toWireDelivery = (delivery: BridgedChannelMessage): unknown => {
  const att = delivery.msg.fileAttachment;
  if (!att?.buffer) return delivery;
  return {
    ...delivery,
    msg: {
      ...delivery.msg,
      fileAttachment: {
        bufferBase64: att.buffer.toString('base64'),
        mimetype: att.mimetype,
        filename: att.filename,
      },
    },
  };
};

export const reviveFileAttachment = (msg: ChannelMessage): void => {
  const att = msg.fileAttachment as {
    buffer?: Buffer | { type?: string; data?: number[] };
    bufferBase64?: string;
    mimetype: string;
    filename: string;
  } | undefined;
  if (!att) return;
  if (typeof att.bufferBase64 === 'string') {
    msg.fileAttachment = {
      buffer: Buffer.from(att.bufferBase64, 'base64'),
      mimetype: att.mimetype,
      filename: att.filename,
    };
    return;
  }
  if (att.buffer && !Buffer.isBuffer(att.buffer) && Array.isArray(att.buffer.data)) {
    att.buffer = Buffer.from(att.buffer.data);
  }
};

import { Router, Request, Response } from 'express';
import { verifyJWT, AuthRequest } from '../middleware/auth.middleware';
import { requireDbUser } from '../middleware/rbac.middleware';
import { callNotificationTracker, getActiveIo } from '../sockets';

const router = Router();

// GET /api/calls/:callId/incoming - Recover incoming call SDP offer & ICE candidates on cold-start
router.get('/:callId/incoming', verifyJWT, requireDbUser, (req: Request, res: Response) => {
  const authUser = (req as AuthRequest).user;
  if (!authUser?.id) return res.status(401).json({ error: 'Unauthorized' });

  const callId = String(req.params.callId || '').trim();
  if (!callId) return res.status(400).json({ error: 'callId wajib diisi.' });

  const call = callNotificationTracker.getIncomingCallForRecipient(callId, authUser.id);
  if (!call) {
    return res.status(404).json({ error: 'Panggilan tidak ditemukan atau sudah berakhir.', status: 'expired' });
  }

  return res.status(200).json({ success: true, ...call });
});

// POST /api/calls/:callId/accept - Mark incoming call accepted immediately when user taps TERIMA
router.post('/:callId/accept', verifyJWT, requireDbUser, (req: Request, res: Response) => {
  const authUser = (req as AuthRequest).user;
  if (!authUser?.id) return res.status(401).json({ error: 'Unauthorized' });

  const callId = String(req.params.callId || '').trim();
  if (!callId) return res.status(400).json({ error: 'callId wajib diisi.' });

  const session = callNotificationTracker.getSession(callId);
  if (!session || session.recipientId !== authUser.id) {
    return res.status(404).json({ error: 'Panggilan tidak ditemukan atau sudah berakhir.', status: 'expired' });
  }

  const { session: accepted, newlyAccepted } = callNotificationTracker.acceptCall(callId);
  if (!accepted) {
    return res.status(409).json({ error: 'Panggilan sudah berakhir.', status: session.status });
  }

  const io = getActiveIo();
  if (io) {
    // Notify caller immediately so caller stops ringing timeout while receiver initializes WebRTC
    io.to(accepted.callerId).emit('call_answering', { call_id: callId, room_id: accepted.roomId });
    if (newlyAccepted) {
      io.to(accepted.recipientId).emit('call_ended', { call_id: callId, reason: 'answered_elsewhere' });
    }
  }

  return res.status(200).json({
    success: true,
    callId: accepted.callId,
    status: accepted.status,
    roomId: accepted.roomId,
    signal: accepted.signal || null,
    iceCandidates: accepted.iceCandidates,
  });
});

// POST /api/calls/:callId/reject - Reject incoming call even before WebRTC/Socket is ready
router.post('/:callId/reject', verifyJWT, requireDbUser, (req: Request, res: Response) => {
  const authUser = (req as AuthRequest).user;
  if (!authUser?.id) return res.status(401).json({ error: 'Unauthorized' });

  const callId = String(req.params.callId || '').trim();
  if (!callId) return res.status(400).json({ error: 'callId wajib diisi.' });

  const session = callNotificationTracker.getSession(callId);
  if (!session || session.recipientId !== authUser.id) {
    return res.status(404).json({ error: 'Panggilan tidak ditemukan.' });
  }

  callNotificationTracker.endCall({
    callId,
    endedByUserId: authUser.id,
    reason: 'rejected',
    rejected: true,
  });

  const io = getActiveIo();
  if (io) {
    io.to(session.callerId).emit('call_ended', { call_id: callId, reason: 'rejected' });
    io.to(session.recipientId).emit('call_ended', { call_id: callId, reason: 'rejected' });
  }

  return res.status(200).json({ success: true, status: 'rejected' });
});

export default router;

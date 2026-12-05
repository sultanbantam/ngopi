import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { verifyJWT, AuthRequest } from '../middleware/auth.middleware';
import { requireDbUser, requireRole } from '../middleware/rbac.middleware';
import { pushNotificationService } from '../services/pushNotification.service';

const router = Router();

const notificationLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Terlalu banyak permintaan notifikasi. Coba lagi sebentar.' },
});

// POST /api/notifications/devices/register
router.post(
  '/devices/register',
  verifyJWT,
  requireDbUser,
  notificationLimiter,
  async (req: Request, res: Response) => {
    try {
      const authUser = (req as AuthRequest).user;
      if (!authUser?.id) return res.status(401).json({ error: 'Unauthorized' });

      const { token, platform, deviceName, deviceModel, osVersion, appVersion } = req.body || {};
      if (!token) {
        return res.status(400).json({ error: 'Push token wajib diisi.' });
      }

      const record = await pushNotificationService.registerDeviceToken({
        userId: authUser.id,
        token: String(token),
        platform: platform ? String(platform) : 'android',
        deviceName: deviceName ? String(deviceName) : null,
        deviceModel: deviceModel ? String(deviceModel) : null,
        osVersion: osVersion ? String(osVersion) : null,
        appVersion: appVersion ? String(appVersion) : null,
      });

      return res.status(200).json({
        success: true,
        device_id: record.id,
        platform: record.platform,
        is_active: record.is_active,
      });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Gagal mendaftarkan token perangkat.' });
    }
  }
);

// POST /api/notifications/devices/unregister
router.post(
  '/devices/unregister',
  verifyJWT,
  requireDbUser,
  async (req: Request, res: Response) => {
    try {
      const authUser = (req as AuthRequest).user;
      if (!authUser?.id) return res.status(401).json({ error: 'Unauthorized' });

      const { token } = req.body || {};
      if (!token) {
        return res.status(400).json({ error: 'Push token wajib diisi.' });
      }

      const deactivated = await pushNotificationService.unregisterDeviceToken(authUser.id, String(token));
      return res.status(200).json({ success: true, deactivated });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Gagal menonaktifkan token perangkat.' });
    }
  }
);

// GET /api/notifications/preferences
router.get('/preferences', verifyJWT, requireDbUser, async (req: Request, res: Response) => {
  try {
    const authUser = (req as AuthRequest).user;
    if (!authUser?.id) return res.status(401).json({ error: 'Unauthorized' });

    const preferences = await pushNotificationService.getPreferences(authUser.id);
    return res.status(200).json({ success: true, preferences });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Gagal memuat preferensi notifikasi.' });
  }
});

// PUT /api/notifications/preferences
router.put('/preferences', verifyJWT, requireDbUser, async (req: Request, res: Response) => {
  try {
    const authUser = (req as AuthRequest).user;
    if (!authUser?.id) return res.status(401).json({ error: 'Unauthorized' });

    const {
      messages_enabled,
      calls_enabled,
      community_enabled,
      activities_enabled,
      system_enabled,
      show_message_preview,
      muted_rooms,
      blocked_users,
    } = req.body || {};

    const preferences = await pushNotificationService.updatePreferences(authUser.id, {
      messages_enabled: typeof messages_enabled === 'boolean' ? messages_enabled : undefined,
      calls_enabled: typeof calls_enabled === 'boolean' ? calls_enabled : undefined,
      community_enabled: typeof community_enabled === 'boolean' ? community_enabled : undefined,
      activities_enabled: typeof activities_enabled === 'boolean' ? activities_enabled : undefined,
      system_enabled: typeof system_enabled === 'boolean' ? system_enabled : undefined,
      show_message_preview: typeof show_message_preview === 'boolean' ? show_message_preview : undefined,
      muted_rooms: Array.isArray(muted_rooms) ? muted_rooms.map(String) : undefined,
      blocked_users: Array.isArray(blocked_users) ? blocked_users.map(String) : undefined,
    });

    return res.status(200).json({ success: true, preferences });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Gagal memperbarui preferensi notifikasi.' });
  }
});

// POST /api/notifications/test - Self-only test push notification
router.post(
  '/test',
  verifyJWT,
  requireDbUser,
  notificationLimiter,
  async (req: Request, res: Response) => {
    try {
      const authUser = (req as AuthRequest).user;
      if (!authUser?.id) return res.status(401).json({ error: 'Unauthorized' });

      const result = await pushNotificationService.sendToUser({
        recipientUserId: authUser.id,
        channelId: 'ngopi_system',
        title: 'Uji Notifikasi Ngopi ☕',
        body: 'Push notification native Android untuk akun Anda sudah aktif!',
        data: { routePath: '/warkop', type: 'test_push' },
      });

      return res.status(200).json({ success: true, ...result });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Gagal mengirim uji notifikasi.' });
    }
  }
);

// POST /api/notifications/announce - Admin/Superadmin only system announcement
router.post(
  '/announce',
  verifyJWT,
  requireDbUser,
  requireRole('admin', 'superadmin'),
  async (req: Request, res: Response) => {
    try {
      const title = String(req.body?.title || '').trim();
      const body = String(req.body?.body || '').trim();
      const routePath = String(req.body?.routePath || '/warkop').trim();

      if (!title || !body) {
        return res.status(400).json({ error: 'Judul dan isi pengumuman wajib diisi.' });
      }

      const result = await pushNotificationService.sendSystemAnnouncement({
        title: title.slice(0, 100),
        body: body.slice(0, 300),
        routePath,
      });

      return res.status(200).json({ success: true, ...result });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Gagal mengirim pengumuman sistem.' });
    }
  }
);

export default router;

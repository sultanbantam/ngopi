import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import helmet from 'helmet';
import http from 'http';
import { Server } from 'socket.io';
import authRoutes from './routes/auth.routes';
import bmcRoutes from './routes/bmc.routes';
import messageRoutes from './routes/message.routes';
import groupRoutes from './routes/group.routes';
import uploadRoutes from './routes/upload.routes';
import settingsRoutes from './routes/settings.routes';
import platformRoutes from './routes/platform.routes';
import faqRoutes from './routes/faq.routes';
import aiRoutes from './routes/ai.routes';
import ticketRoutes from './routes/ticket.routes';
import adminRoutes from './routes/admin.routes';
import paymentRoutes from './routes/payment.routes';
import ogRoutes from './routes/og.routes';
import keysRoutes from './routes/keys.routes';
import jukeboxRoutes from './routes/jukebox.routes';
import ambientRoutes from './routes/ambient.routes';
import gameRoutes from './routes/game.routes';
import leaderboardRoutes from './routes/leaderboard.routes';
import pokemonRoutes from './routes/pokemon.routes';
import eventRoutes from './routes/event.routes';
import meshRoutes from './routes/mesh.routes';
import complianceRoutes from './routes/compliance.routes';
import moderationRoutes from './routes/moderation.routes';
import htRoutes from './routes/ht.routes';
import emergencyRoutes from './routes/emergency.routes';
import albumRoutes from './routes/album.routes';
import merchantRoutes from './routes/merchant.routes';
import partnershipRoutes from './routes/partnership.routes';
import chessProRoutes from './routes/chessPro.routes';
import telecomRoutes from './routes/telecom.routes';
import ngopinomicRoutes from './routes/ngopinomic.routes';
import cekkesRoutes from './routes/cekkes.routes';
import greenRoutes from './routes/green.routes';
import boomboomRoutes from './routes/boomboom.routes';
import libraryRoutes from './routes/library.routes';
import notificationRoutes from './routes/notification.routes';
import callRoutes from './routes/call.routes';
import { setupSocket } from './sockets';
import { checkinReminderService } from './services/checkinReminder.service';
import { PointsManager } from './utils/pointsManager';
import { apiLimiter } from './middleware/rateLimiter';
import { corsOrigin, encodeJsonResponse, sanitizeRequest } from './middleware/security.middleware';
import path from 'path';

dotenv.config();

const app = express();
app.set('trust proxy', true);
const PORT = process.env.PORT || 3000;

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      defaultSrc: ["'self'"],
      connectSrc: [
        "'self'",
        'https://ngopi.top',
        'https://www.ngopi.top',
        'https://api.ngopi.top',
        'wss://api.ngopi.top',
        'https://www.bamboochat.click',
        'https://bamboochat.click',
        'wss://api.bamboochat.click',
      ],
      imgSrc: ["'self'", 'data:', 'blob:'],
      mediaSrc: ["'self'", 'data:', 'blob:'],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: [],
    },
  },
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));
app.use(cors({ origin: corsOrigin, credentials: true, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] }));
app.use(express.json({
  limit: '50mb',
  verify: (req: any, _res, buf) => {
    req.rawBody = buf.toString('utf8');
  },
}));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(cookieParser());
app.use(sanitizeRequest);
app.use(encodeJsonResponse);
app.use('/api', apiLimiter);

// Serve static files from uploads folder with long-term cache headers
// Files are uniquely named (timestamp-based) so immutable caching is safe
app.use('/uploads', express.static(path.join(__dirname, '../uploads'), {
  maxAge: '365d',
  immutable: true,
  etag: true,
  lastModified: true,
  setHeaders: (res, filePath) => {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const ext = path.extname(filePath).toLowerCase();
    const inlineMediaExts = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.mp4', '.mov', '.webm', '.mp3', '.m4a', '.wav', '.ogg', '.aac']);
    if (!inlineMediaExts.has(ext)) {
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(filePath).replace(/"/g, '')}"`);
    }
  },
}));

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/bmc', bmcRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/groups', groupRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/platforms', platformRoutes);
app.use('/api/faqs', faqRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/tickets', ticketRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/og', ogRoutes);
app.use('/api/keys', keysRoutes);
app.use('/api/jukebox', jukeboxRoutes);
app.use('/api/ambient', ambientRoutes);
app.use('/api/games', gameRoutes);
app.use('/api/gapleh', gameRoutes);
app.use('/api/leaderboard', leaderboardRoutes);
app.use('/api/pokemon', pokemonRoutes);
app.use('/api/events', eventRoutes);
app.use('/api/mesh', meshRoutes);
app.use('/api/compliance', complianceRoutes);
app.use('/api/user', complianceRoutes);
app.use('/api/moderation', moderationRoutes);
app.use('/api/ht', htRoutes);
app.use('/api/emergency', emergencyRoutes);
app.use('/api/albums', albumRoutes);
app.use('/api/merchant', merchantRoutes);
app.use('/api/partnership', partnershipRoutes);
app.use('/api/chess/pro', chessProRoutes);
app.use('/api/telecom', telecomRoutes);
app.use('/api/ngopinomic', ngopinomicRoutes);
app.use('/api/cekkes', cekkesRoutes);
app.use('/api/green', greenRoutes);
app.use('/api/boomboom', boomboomRoutes);
app.use('/api/library', libraryRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/calls', callRoutes);

// Health check endpoint
app.get('/api/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

// Global error handler
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Unhandled server error:', err);
  res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

// Create HTTP server
const server = http.createServer(app);

// Initialize Socket.IO
const io = new Server(server, {
  maxHttpBufferSize: 1e8, // 100 MB
  cors: {
    origin: corsOrigin,
    methods: ['GET', 'POST'],
    credentials: true,
  }
});

// Setup Socket.IO logic
setupSocket(io);

server.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
  checkinReminderService.start();
  PointsManager.refreshAllBalancesFromDb().catch(() => {});
});
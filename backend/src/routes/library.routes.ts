import { Router, Request, Response } from 'express';
import { prisma } from '../utils/prisma';
import { verifyJWT, AuthRequest } from '../middleware/auth.middleware';
import { requireDbUser } from '../middleware/rbac.middleware';
import { pointsEconomyService } from '../services/points.service';
import { PointsManager } from '../utils/pointsManager';
import { centralPointsService } from '../services/centralPoints.service';
import { evaluateLiteraryWork } from '../services/libraryEvaluator.service';
import { pushNotificationService } from '../services/pushNotification.service';

const router = Router();

// GET /api/library/works - List published works (+ own drafts if authenticated query)
router.get('/works', async (req: Request, res: Response) => {
  try {
    const category = req.query.category ? String(req.query.category).trim().toLowerCase() : '';
    const q = req.query.q ? String(req.query.q).trim() : '';
    const authorId = req.query.authorId ? String(req.query.authorId).trim() : '';

    const where: any = {};
    if (authorId) {
      where.author_id = authorId;
    } else {
      where.status = 'published';
    }
    if (category && category !== 'all') {
      where.category = category;
    }
    if (q) {
      where.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { synopsis: { contains: q, mode: 'insensitive' } },
        { author_name: { contains: q, mode: 'insensitive' } },
      ];
    }

    const works = await prisma.libraryWork.findMany({
      where,
      orderBy: [{ updated_at: 'desc' }],
      take: 60,
      include: {
        _count: { select: { chapters: true, tips: true } },
      },
    });

    res.json({ success: true, works });
  } catch (err: any) {
    console.error('[LibraryRoutes] GET /works error:', err);
    res.status(500).json({ success: false, error: err?.message || 'Gagal memuat daftar perpustakaan.' });
  }
});

// GET /api/library/works/:id - Detail karya + daftar bab
router.get('/works/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id || '');
    const work = await prisma.libraryWork.findUnique({
      where: { id },
      include: {
        chapters: { orderBy: { chapter_number: 'asc' } },
        _count: { select: { tips: true } },
      },
    });
    if (!work) {
      return res.status(404).json({ success: false, error: 'Karya tidak ditemukan.' });
    }

    await prisma.libraryWork.update({
      where: { id },
      data: { views_count: { increment: 1 } },
    });

    return res.json({ success: true, work: { ...work, views_count: work.views_count + 1 } });
  } catch (err: any) {
    console.error('[LibraryRoutes] GET /works/:id error:', err);
    return res.status(500).json({ success: false, error: err?.message || 'Gagal memuat detail karya.' });
  }
});

// POST /api/library/works - Terbitkan karya baru (buku, novel, esai, puisi, artikel)
router.post('/works', verifyJWT, requireDbUser, async (req: Request, res: Response) => {
  try {
    const authUser = (req as AuthRequest).user;
    if (!authUser?.id) return res.status(401).json({ success: false, error: 'Unauthorized' });

    const dbUser = await prisma.user.findUnique({
      where: { id: authUser.id },
      select: { id: true, username: true, display_name: true },
    });
    if (!dbUser) return res.status(401).json({ success: false, error: 'Akun tidak ditemukan.' });

    const title = String(req.body?.title || '').trim();
    const synopsis = String(req.body?.synopsis || '').trim();
    const category = String(req.body?.category || 'fiksi').trim().toLowerCase();
    const coverEmoji = String(req.body?.cover_emoji || '📚').trim().slice(0, 8) || '📚';
    const firstChapterTitle = String(req.body?.first_chapter_title || 'Bab 1').trim();
    const firstChapterContent = String(req.body?.first_chapter_content || '').trim();

    if (!title || title.length < 3) {
      return res.status(400).json({ success: false, error: 'Judul karya minimal 3 karakter.' });
    }
    if (!synopsis || synopsis.length < 10) {
      return res.status(400).json({ success: false, error: 'Sinopsis atau deskripsi karya minimal 10 karakter.' });
    }
    if (!firstChapterContent || firstChapterContent.length < 40) {
      return res.status(400).json({
        success: false,
        error: 'Isi Bab 1 minimal 40 karakter agar AI kurator dapat menilai kualitas tulisan secara objektif.',
      });
    }

    const allowedCategories = ['fiksi', 'esai', 'puisi', 'edukasi', 'komunitas', 'diary', 'novel', 'cerita', 'dongeng'];
    const safeCategory = allowedCategories.includes(category) ? category : 'fiksi';

    const evaluation = await evaluateLiteraryWork({
      title,
      synopsis,
      content: firstChapterContent,
      category: safeCategory,
      isChapterOnly: false,
    });

    if (evaluation.isSpam) {
      return res.status(400).json({
        success: false,
        error: `Validasi AI: ${evaluation.feedback}`,
        evaluation,
      });
    }

    const work = await prisma.libraryWork.create({
      data: {
        author_id: dbUser.id,
        author_username: dbUser.username,
        author_name: dbUser.display_name || dbUser.username,
        title: title.slice(0, 150),
        synopsis: synopsis.slice(0, 1200),
        category: safeCategory,
        cover_emoji: coverEmoji,
        status: 'published',
        ai_score: evaluation.score,
        ai_grade: evaluation.grade,
        ai_feedback: evaluation.feedback,
        points_awarded: evaluation.pointsAwarded,
        chapters: firstChapterContent
          ? {
              create: {
                chapter_number: 1,
                title: firstChapterTitle.slice(0, 150),
                content: firstChapterContent,
                word_count: firstChapterContent.split(/\s+/).filter(Boolean).length,
              },
            }
          : undefined,
      },
      include: { chapters: true },
    });

    // Proportional AI-validated author reward (0 - 1,500 Ngopi Points)
    if (evaluation.pointsAwarded > 0) {
      try {
        const awardRes = await centralPointsService.awardPoints({
          userId: dbUser.id,
          amount: evaluation.pointsAwarded,
          category: 'pustaka',
          activityCode: 'pustaka_work_reward',
          idempotencyKey: `pustaka_work:${work.id}`,
          description: `Apresiasi AI (${evaluation.grade} • ${evaluation.score}/100) Karya: ${work.title}`,
          metadata: { workId: work.id, grade: evaluation.grade, score: evaluation.score },
        });
        PointsManager.setPoints(dbUser.id, awardRes.balance, true, true);
        if (dbUser.username) PointsManager.setPoints(dbUser.username, awardRes.balance, true, true);
      } catch (ptsErr) {
        console.warn('[LibraryRoutes] Failed crediting work reward:', ptsErr);
      }
    }

    pushNotificationService
      .sendToUser({
        recipientUserId: dbUser.id,
        channelId: 'ngopi_activities',
        category: 'pustaka',
        title: 'Karya Diterbitkan di Ngopi Pustaka 📚',
        body:
          evaluation.pointsAwarded > 0
            ? `"${work.title}" berhasil terbit (Nilai ${evaluation.grade}) dan meraih +${evaluation.pointsAwarded} Poin Ngopi.`
            : `"${work.title}" berhasil terbit di Ngopi Pustaka (Nilai ${evaluation.grade}).`,
        data: { routePath: '/pustaka', type: 'library_work_published', workId: work.id },
        dedupKey: `lib-pub:${work.id}`,
      })
      .catch(() => {});

    return res.status(201).json({
      success: true,
      work,
      evaluation,
      message: `Karya terbit! Validasi AI: Grade ${evaluation.grade} (${evaluation.score}/100 • ${evaluation.tierLabel}) → +${evaluation.pointsAwarded.toLocaleString('id-ID')} Poin Ngopi!`,
    });
  } catch (err: any) {
    console.error('[LibraryRoutes] POST /works error:', err);
    return res.status(500).json({ success: false, error: err?.message || 'Gagal menerbitkan karya.' });
  }
});

// POST /api/library/works/:id/chapters - Tambah bab baru pada karya milik sendiri
router.post('/works/:id/chapters', verifyJWT, requireDbUser, async (req: Request, res: Response) => {
  try {
    const authUser = (req as AuthRequest).user;
    if (!authUser?.id) return res.status(401).json({ success: false, error: 'Unauthorized' });

    const workId = String(req.params.id || '');
    const work = await prisma.libraryWork.findUnique({
      where: { id: workId },
      include: { chapters: { orderBy: { chapter_number: 'desc' }, take: 1 } },
    });
    if (!work) return res.status(404).json({ success: false, error: 'Karya tidak ditemukan.' });
    if (work.author_id !== authUser.id) {
      return res.status(403).json({ success: false, error: 'Hanya penulis asli yang dapat menambah bab.' });
    }

    const title = String(req.body?.title || '').trim();
    const content = String(req.body?.content || '').trim();
    if (!title || !content) {
      return res.status(400).json({ success: false, error: 'Judul bab dan isi tulisan wajib diisi.' });
    }

    const evaluation = await evaluateLiteraryWork({
      title: `${work.title} - ${title}`,
      synopsis: work.synopsis,
      content,
      category: work.category,
      isChapterOnly: true,
    });

    if (evaluation.isSpam) {
      return res.status(400).json({
        success: false,
        error: `Validasi AI: ${evaluation.feedback}`,
        evaluation,
      });
    }

    const nextNumber = (work.chapters[0]?.chapter_number || 0) + 1;
    const chapter = await prisma.libraryChapter.create({
      data: {
        work_id: workId,
        chapter_number: nextNumber,
        title: title.slice(0, 150),
        content,
        word_count: content.split(/\s+/).filter(Boolean).length,
      },
    });

    await prisma.libraryWork.update({
      where: { id: workId },
      data: { updated_at: new Date() },
    });

    if (evaluation.pointsAwarded > 0) {
      try {
        const awardRes = await centralPointsService.awardPoints({
          userId: authUser.id,
          amount: evaluation.pointsAwarded,
          category: 'pustaka',
          activityCode: 'pustaka_chapter_reward',
          idempotencyKey: `pustaka_chapter:${chapter.id}`,
          description: `Apresiasi AI Bab ${nextNumber} (${evaluation.grade} • ${evaluation.score}/100): ${work.title}`,
          metadata: { workId, chapterId: chapter.id, chapterNumber: nextNumber, grade: evaluation.grade },
        });
        PointsManager.setPoints(authUser.id, awardRes.balance, true, true);
        if (authUser.username) PointsManager.setPoints(authUser.username, awardRes.balance, true, true);
      } catch (ptsErr) {
        console.warn('[LibraryRoutes] Failed crediting chapter reward:', ptsErr);
      }
    }

    return res.status(201).json({
      success: true,
      chapter,
      evaluation,
      message: `Bab ${nextNumber} terbit! Validasi AI: Grade ${evaluation.grade} (${evaluation.score}/100) → +${evaluation.pointsAwarded.toLocaleString('id-ID')} Poin Ngopi!`,
    });
  } catch (err: any) {
    console.error('[LibraryRoutes] POST /works/:id/chapters error:', err);
    return res.status(500).json({ success: false, error: err?.message || 'Gagal menambah bab.' });
  }
});

// POST /api/library/works/:id/tip - Apresiasi Poin Ngopi untuk Penulis
router.post('/works/:id/tip', verifyJWT, requireDbUser, async (req: Request, res: Response) => {
  try {
    const authUser = (req as AuthRequest).user;
    if (!authUser?.id) return res.status(401).json({ success: false, error: 'Unauthorized' });

    const workId = String(req.params.id || '');
    const amount = Math.floor(Number(req.body?.amount || 0));
    const message = String(req.body?.message || '').trim().slice(0, 160);

    if (!Number.isFinite(amount) || amount < 10 || amount > 50000) {
      return res.status(400).json({ success: false, error: 'Tip apresiasi minimal 10 Poin dan maksimal 50.000 Poin.' });
    }

    const work = await prisma.libraryWork.findUnique({ where: { id: workId } });
    if (!work) return res.status(404).json({ success: false, error: 'Karya tidak ditemukan.' });
    if (work.author_id === authUser.id) {
      return res.status(400).json({ success: false, error: 'Tidak dapat memberi tip ke karya sendiri.' });
    }

    const clientIdem = String(req.headers['idempotency-key'] || req.body?.idempotency_key || '').trim();
    const idempotencyKey =
      clientIdem || `tip:${authUser.id}:${workId}:${amount}:${Math.floor(Date.now() / 5000)}`;

    let trfRes: {
      idempotent: boolean;
      senderBalance: number;
      recipientBalance: number;
      referenceCode: string;
    };
    try {
      trfRes = await prisma.$transaction(async (tx: any) => {
        const resTransfer = await centralPointsService.transferPoints(
          {
            senderId: authUser.id,
            recipientId: work.author_id,
            amount,
            category: 'pustaka',
            debitActivityCode: 'pustaka_tip_out',
            creditActivityCode: 'pustaka_tip_in',
            idempotencyKey,
            debitDescription: `Apresiasi Penulis @${work.author_username} untuk "${work.title}"`,
            creditDescription: `Tip Pembaca untuk karya "${work.title}"`,
            metadata: { workId, authorUsername: work.author_username },
          },
          tx
        );

        if (!resTransfer.idempotent) {
          await tx.libraryTip.create({
            data: {
              work_id: workId,
              from_user_id: authUser.id,
              to_user_id: work.author_id,
              amount,
              message: message || null,
            },
          });
          await tx.libraryWork.update({
            where: { id: workId },
            data: { total_tip_points: { increment: amount } },
          });
        }

        return resTransfer;
      });
    } catch (tipErr: any) {
      const msg = String(tipErr?.message || 'Gagal mengirim tip.');
      const status = msg.includes('tidak mencukupi') ? 400 : 500;
      return res.status(status).json({ success: false, error: msg });
    }

    const ref = trfRes.referenceCode;
    const readerBal = trfRes.senderBalance;
    const authorBal = trfRes.recipientBalance;

    PointsManager.setPoints(authUser.id, readerBal, true, true);
    if (authUser.username) PointsManager.setPoints(authUser.username, readerBal, true, true);
    PointsManager.setPoints(work.author_id, authorBal, true, true);
    if (work.author_username) PointsManager.setPoints(work.author_username, authorBal, true, true);

    pushNotificationService
      .sendToUser({
        recipientUserId: work.author_id,
        actorUserId: authUser.id,
        channelId: 'ngopi_activities',
        title: 'Apresiasi Karya di Ngopi Pustaka',
        body: `@${authUser.username || 'Pembaca'} mengirim +${amount.toLocaleString('id-ID')} Poin untuk "${work.title}".`,
        data: { routePath: '/pustaka', type: 'library_tip', workId },
        dedupKey: `tip:${ref}`,
      })
      .catch(() => {});

    return res.json({
      success: true,
      reader_balance: readerBal,
      total_tip_points: work.total_tip_points + amount,
      message: `Terima kasih! ${amount} Poin berhasil dikirim ke penulis @${work.author_username}.`,
    });
  } catch (err: any) {
    console.error('[LibraryRoutes] POST /works/:id/tip error:', err);
    return res.status(500).json({ success: false, error: err?.message || 'Gagal mengirim tip.' });
  }
});

export default router;

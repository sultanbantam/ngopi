import { Request, Response } from 'express';
import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { pointsEconomyService } from '../services/points.service';
import { PointsManager } from '../utils/pointsManager';
import { centralPointsService } from '../services/centralPoints.service';
import { telecomService } from '../services/telecom.service';
import { prisma } from '../utils/prisma';

const PI_API_URL = 'https://api.minepi.com/v2';
const HISTORY_FILE = path.join(__dirname, '../../uploads/pi_payment_history.json');
const STAKING_FILE = path.join(__dirname, '../../uploads/pi_staking_positions.json');
const creditedPaymentIds = new Set<string>();

const STAKING_TIERS: Record<number, { minDigits: number; maxDigits: number; label: string }> = {
  1: { minDigits: 7, maxDigits: 10, label: 'Staking 1 Tahun (>10.000 PI) — Nomor 7–10 Digit' },
  2: { minDigits: 4, maxDigits: 6, label: 'Staking 2 Tahun (>10.000 PI) — Nomor 4–6 Digit' },
  3: { minDigits: 3, maxDigits: 3, label: 'Staking 3 Tahun (>10.000 PI) — Nomor Eksklusif 3 Digit' },
  4: { minDigits: 2, maxDigits: 2, label: 'Staking 4 Tahun (>10.000 PI) — Nomor Eksklusif 2 Digit' },
};

export interface PiStakingRecord {
  paymentId: string;
  txid: string;
  userId: string;
  username?: string;
  staked_pi: number;
  duration_years: number;
  desired_number: string;
  tier_label: string;
  staked_at: string;
  unlock_at: string;
  explorer_url: string;
}

export interface PiPaymentRecord {
  paymentId: string;
  txid: string;
  userId: string;
  username?: string;
  amount: number;
  memo: string;
  type: string;
  points_credited: number;
  activated_identity?: { number?: string; email?: string };
  explorer_url: string;
  created_at: string;
}

function loadHistory(): PiPaymentRecord[] {
  try {
    if (fs.existsSync(HISTORY_FILE)) {
      const raw = fs.readFileSync(HISTORY_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch (_) {}
  return [];
}

function saveHistoryRecord(record: PiPaymentRecord) {
  try {
    const dir = path.dirname(HISTORY_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const list = loadHistory().filter((r) => r.paymentId !== record.paymentId);
    list.unshift(record);
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(list.slice(0, 500), null, 2), 'utf-8');
  } catch (e) {
    console.warn('[PiPayment] Failed saving history:', e);
  }
}

function loadStakingPositions(): PiStakingRecord[] {
  try {
    if (fs.existsSync(STAKING_FILE)) {
      const raw = fs.readFileSync(STAKING_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch (_) {}
  return [];
}

function saveStakingRecord(record: PiStakingRecord) {
  try {
    const dir = path.dirname(STAKING_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const list = loadStakingPositions().filter((r) => r.paymentId !== record.paymentId);
    list.unshift(record);
    fs.writeFileSync(STAKING_FILE, JSON.stringify(list.slice(0, 500), null, 2), 'utf-8');
  } catch (e) {
    console.warn('[PiPayment] Failed saving staking record:', e);
  }
}

export const getStakingPositions = async (req: Request, res: Response) => {
  try {
    const userId = String(req.query.userId || '').trim();
    const list = loadStakingPositions();
    const filtered = (userId ? list.filter((r) => r.userId === userId) : list.slice(0, 50)).map((r) => ({
      ...r,
      status: Date.now() >= new Date(r.unlock_at).getTime() ? 'UNLOCKED' : 'LOCKED',
    }));
    return res.status(200).json({ success: true, positions: filtered });
  } catch (error: any) {
    return res.status(500).json({ success: false, error: error?.message || 'Failed to load Pi staking positions' });
  }
};

export const getPaymentHistory = async (req: Request, res: Response) => {
  try {
    const userId = String(req.query.userId || '').trim();
    const list = loadHistory();
    const filtered = userId ? list.filter((r) => r.userId === userId) : list.slice(0, 50);
    return res.status(200).json({ success: true, transactions: filtered });
  } catch (error: any) {
    return res.status(500).json({ success: false, error: error?.message || 'Failed to load Pi payment history' });
  }
};

export const approvePayment = async (req: Request, res: Response) => {
  try {
    const { paymentId } = req.body;

    if (!paymentId) {
      return res.status(400).json({ error: 'paymentId is required' });
    }

    const apiKey = process.env.PI_API_KEY;
    if (!apiKey) {
      console.error('[PiPayment] Approve failed: PI_API_KEY is missing from backend .env');
      return res.status(500).json({ error: 'PI_API_KEY belum dikonfigurasi di server (/opt/ngopi/backend/.env).' });
    }

    const response = await axios.post(
      `${PI_API_URL}/payments/${paymentId}/approve`,
      {},
      {
        headers: {
          Authorization: `Key ${apiKey}`,
        },
        timeout: 15000,
      }
    );

    return res.status(200).json(response.data);
  } catch (error: any) {
    console.error('Approve Payment Error:', error.response?.data || error.message);
    return res.status(error.response?.status || 500).json({
      error: error.response?.data?.error_message || error.response?.data?.error || 'Failed to approve payment',
    });
  }
};

export const completePayment = async (req: Request, res: Response) => {
  try {
    const { paymentId, txid, userId: bodyUserId, username: bodyUsername } = req.body;

    if (!paymentId || !txid) {
      return res.status(400).json({ error: 'paymentId and txid are required' });
    }

    const apiKey = process.env.PI_API_KEY;
    if (!apiKey) {
      console.error('[PiPayment] Complete failed: PI_API_KEY is missing from backend .env');
      return res.status(500).json({ error: 'PI_API_KEY belum dikonfigurasi di server (/opt/ngopi/backend/.env).' });
    }

    const response = await axios.post(
      `${PI_API_URL}/payments/${paymentId}/complete`,
      { txid },
      {
        headers: {
          Authorization: `Key ${apiKey}`,
        },
        timeout: 15000,
      }
    );

    const payment = response.data || {};
    const metadata = payment.metadata || {};
    const targetUserId = String(metadata.userId || bodyUserId || '').trim();
    const targetUsername = String(metadata.username || bodyUsername || '').trim();
    const paymentType = String(metadata.type || 'ngopi_points_topup');
    const pointsAmount = Math.floor(Number(metadata.points_amount || 0));

    let newBalance: number | undefined;
    let activatedIdentity: { number?: string; email?: string } | undefined;
    let stakingRecord: PiStakingRecord | undefined;

    const isTestnet = payment.network !== 'Pi Network';
    const explorerUrl = isTestnet
      ? `https://blockexplorer.minepi.com/testnet/tx/${txid}`
      : `https://blockexplorer.minepi.com/mainnet/tx/${txid}`;

    if (targetUserId && !creditedPaymentIds.has(String(paymentId))) {
      creditedPaymentIds.add(String(paymentId));

      // 1. Points Top-up
      if (paymentType === 'ngopi_points_topup' && pointsAmount > 0) {
        try {
          const topupRes = await centralPointsService.awardPoints({
            userId: targetUserId,
            amount: pointsAmount,
            category: 'ngopinomic',
            activityCode: 'pi_points_topup',
            idempotencyKey: `pi_payment:${paymentId}:topup`,
            description: `Top-up Poin via Pi Network (${payment.amount || '?'} Pi)`,
            metadata: { paymentId, piAmount: payment.amount },
          });
          newBalance = topupRes.balance;
          PointsManager.setPoints(targetUserId, topupRes.balance, true, true);
          if (targetUsername) {
            PointsManager.setPoints(targetUsername, topupRes.balance, true, true);
          }
        } catch (ptsErr) {
          console.warn('[PiPayment] Failed crediting Ngopi Points:', ptsErr);
        }
      }

      // 2. Custom Identity Activation (Nomor Cantik / Email @ngopi.top / Bundling)
      if (
        paymentType === 'ngopi_identity_number' ||
        paymentType === 'ngopi_identity_email' ||
        paymentType === 'ngopi_identity_bundle'
      ) {
        try {
          const dbUser = await prisma.user.findUnique({
            where: { id: targetUserId },
            select: { id: true, username: true, role: true, bmc_id: true },
          });
          if (dbUser) {
            const actRes = await telecomService.activatePaidIdentityViaPi(dbUser, {
              desiredNumber: metadata.desired_number ? String(metadata.desired_number) : undefined,
              desiredEmail: metadata.desired_email ? String(metadata.desired_email) : undefined,
            });
            if (actRes.success) {
              activatedIdentity = { number: actRes.number, email: actRes.email };
            }
          }
        } catch (idErr) {
          console.warn('[PiPayment] Failed activating Ngopi identity:', idErr);
        }
      }

      // 2b. Pi Staking Deposit (> 10,000 PI for 1-4 years -> Custom Ngopi Number)
      if (paymentType === 'ngopi_pi_staking') {
        try {
          const stakeYears = Math.floor(Number(metadata.stake_years || 0));
          const stakedPi = Number(payment.amount || 0);
          const desiredNum = String(metadata.desired_number || '').replace(/\D/g, '').trim();
          const tier = STAKING_TIERS[stakeYears];

          if (
            tier &&
            stakedPi > 10000 &&
            desiredNum.length >= tier.minDigits &&
            desiredNum.length <= tier.maxDigits
          ) {
            const dbUser = await prisma.user.findUnique({
              where: { id: targetUserId },
              select: { id: true, username: true, role: true, bmc_id: true },
            });
            if (dbUser) {
              const actRes = await telecomService.activatePaidIdentityViaPi(dbUser, {
                desiredNumber: desiredNum,
              });
              if (actRes.success) {
                activatedIdentity = { number: actRes.number };
                const stakedAt = new Date();
                const unlockAt = new Date(stakedAt);
                unlockAt.setFullYear(unlockAt.getFullYear() + stakeYears);

                stakingRecord = {
                  paymentId: String(paymentId),
                  txid: String(txid),
                  userId: targetUserId,
                  username: targetUsername || dbUser.username,
                  staked_pi: stakedPi,
                  duration_years: stakeYears,
                  desired_number: actRes.number || desiredNum,
                  tier_label: tier.label,
                  staked_at: stakedAt.toISOString(),
                  unlock_at: unlockAt.toISOString(),
                  explorer_url: explorerUrl,
                };
                saveStakingRecord(stakingRecord);
              }
            }
          }
        } catch (stakeErr) {
          console.warn('[PiPayment] Failed activating Pi staking position:', stakeErr);
        }
      }

      // 3. Author Tip in Ngopi Pustaka via Pi
      if (paymentType === 'ngopi_library_tip' && metadata.workId) {
        try {
          const workId = String(metadata.workId);
          const work = await prisma.libraryWork.findUnique({ where: { id: workId } });
          if (work) {
            const equivalentPoints = Math.max(100, Math.round(Number(payment.amount || 1) * 1000));
            const tipRes = await centralPointsService.awardPoints({
              userId: work.author_id,
              amount: equivalentPoints,
              category: 'pustaka',
              activityCode: 'pi_library_tip',
              idempotencyKey: `pi_payment:${paymentId}:library_tip`,
              description: `Tip Pi (${payment.amount || 1} Pi) untuk karya "${work.title}"`,
              metadata: { paymentId, workId, piAmount: payment.amount },
            });
            const authorBal = tipRes.balance;
            PointsManager.setPoints(work.author_id, authorBal, true, true);
            PointsManager.setPoints(work.author_username, authorBal, true, true);

            await prisma.$transaction([
              prisma.libraryTip.create({
                data: {
                  work_id: workId,
                  from_user_id: targetUserId,
                  to_user_id: work.author_id,
                  amount: equivalentPoints,
                  message: `Tip via Pi Network (${payment.amount || 1} Pi)`,
                },
              }),
              prisma.libraryWork.update({
                where: { id: workId },
                data: { total_tip_points: { increment: equivalentPoints } },
              }),
            ]);
          }
        } catch (tipErr) {
          console.warn('[PiPayment] Failed crediting library author tip:', tipErr);
        }
      }
    }

    saveHistoryRecord({
      paymentId: String(paymentId),
      txid: String(txid),
      userId: targetUserId,
      username: targetUsername || undefined,
      amount: Number(payment.amount || 0),
      memo: String(payment.memo || 'Transaksi Pi Ngopi'),
      type: paymentType,
      points_credited: newBalance !== undefined ? pointsAmount : 0,
      activated_identity: activatedIdentity,
      explorer_url: explorerUrl,
      created_at: new Date().toISOString(),
    });

    return res.status(200).json({
      ...payment,
      points_credited: newBalance !== undefined ? pointsAmount : 0,
      new_balance: newBalance,
      activated_identity: activatedIdentity,
      staking_record: stakingRecord,
      explorer_url: explorerUrl,
    });
  } catch (error: any) {
    console.error('Complete Payment Error:', error.response?.data || error.message);
    return res.status(error.response?.status || 500).json({
      error: error.response?.data?.error_message || error.response?.data?.error || 'Failed to complete payment',
    });
  }
};

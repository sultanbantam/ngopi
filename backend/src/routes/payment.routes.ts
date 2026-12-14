import { Router } from 'express';
import { approvePayment, completePayment, getPaymentHistory, getStakingPositions } from '../controllers/payment.controller';

const router = Router();

router.get('/history', getPaymentHistory);
router.get('/staking', getStakingPositions);
router.post('/approve', approvePayment);
router.post('/complete', completePayment);

export default router;

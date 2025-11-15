// ============================================
// BABY - AUTOMATED PAYMENT BACKEND SERVER
// ============================================
// This handles PayPal webhooks and auto-activates tokens

const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const crypto = require('crypto');

const app = express();
app.use(bodyParser.json());
app.use(cors());

// ============================================
// CONFIG - CHANGE THESE!
// ============================================
const PORT = 3000;
const PAYPAL_WEBHOOK_ID = "YOUR_WEBHOOK_ID"; // Get from PayPal dashboard
const PAYPAL_SECRET = "YOUR_WEBHOOK_SECRET";

// Token packages
const PACKAGES = {
  basic: { price: 5, tokens: 2000, name: "Basic Package" },
  premium: { price: 10, tokens: 5000, name: "Premium Package" }
};

// Simple in-memory database (use MongoDB/PostgreSQL in production)
const users = {};
const payments = [];

// ============================================
// HELPER: Generate activation code for user
// ============================================
function generateActivationCode(email, tokens) {
  const expiryDate = new Date();
  expiryDate.setDate(expiryDate.getDate() + 30); // 30 days from now
  
  const userData = {
    email: email,
    tokens: tokens,
    purchaseDate: new Date().toISOString(),
    expiryDate: expiryDate.toISOString(),
    isActive: true
  };
  
  users[email] = userData;
  
  // Generate code that extension can use
  const activationCode = Buffer.from(JSON.stringify(userData)).toString('base64');
  
  return activationCode;
}

// ============================================
// ENDPOINT: PayPal Webhook (Auto-activation!)
// ============================================
app.post('/webhook/paypal', async (req, res) => {
  console.log('📥 PayPal webhook received!');
  
  const payment = req.body;
  
  // Verify webhook signature (security!)
  const webhookId = req.headers['paypal-transmission-id'];
  const timestamp = req.headers['paypal-transmission-time'];
  const signature = req.headers['paypal-transmission-sig'];
  
  // TODO: Verify signature with PayPal API
  // For now, we'll trust it (add verification in production!)
  
  // Check if payment is completed
  if (payment.event_type === 'PAYMENT.SALE.COMPLETED') {
    const payerEmail = payment.resource.payer.email_address;
    const amount = parseFloat(payment.resource.amount.total);
    const paymentId = payment.resource.id;
    
    console.log(`✅ Payment received: ${amount} from ${payerEmail}`);
    
    // Determine package based on amount
    let packageType = 'basic';
    if (amount >= 10) packageType = 'premium';
    
    const pkg = PACKAGES[packageType];
    
    // Generate activation code
    const activationCode = generateActivationCode(payerEmail, pkg.tokens);
    
    // Store payment record
    payments.push({
      paymentId: paymentId,
      email: payerEmail,
      amount: amount,
      tokens: pkg.tokens,
      date: new Date().toISOString(),
      activationCode: activationCode
    });
    
    // TODO: Send email to user with activation code
    console.log(`📧 Send to ${payerEmail}:`);
    console.log(`   Activation Code: ${activationCode}`);
    console.log(`   Tokens: ${pkg.tokens}`);
    
    res.status(200).send('OK');
  } else {
    res.status(200).send('Event ignored');
  }
});

// ============================================
// ENDPOINT: Activate tokens (Extension calls this!)
// ============================================
app.post('/api/activate', (req, res) => {
  const { activationCode } = req.body;
  
  try {
    const userData = JSON.parse(Buffer.from(activationCode, 'base64').toString());
    
    // Check if code is valid
    if (users[userData.email] && users[userData.email].isActive) {
      res.json({
        success: true,
        tokens: userData.tokens,
        expiryDate: userData.expiryDate,
        message: `${userData.tokens} tokens activated! Valid until ${new Date(userData.expiryDate).toLocaleDateString()}`
      });
    } else {
      res.json({
        success: false,
        message: 'Invalid or expired activation code'
      });
    }
  } catch (error) {
    res.json({
      success: false,
      message: 'Invalid activation code format'
    });
  }
});

// ============================================
// ENDPOINT: Check if user needs renewal
// ============================================
app.post('/api/check-expiry', (req, res) => {
  const { email } = req.body;
  
  if (!users[email]) {
    res.json({
      needsRenewal: false,
      message: 'User not found'
    });
    return;
  }
  
  const user = users[email];
  const expiryDate = new Date(user.expiryDate);
  const now = new Date();
  const daysLeft = Math.ceil((expiryDate - now) / (1000 * 60 * 60 * 24));
  
  if (daysLeft <= 0) {
    res.json({
      needsRenewal: true,
      message: `Your tokens expired! Purchase again to continue.`,
      daysLeft: 0
    });
  } else if (daysLeft <= 7) {
    res.json({
      needsRenewal: false,
      showReminder: true,
      message: `${daysLeft} days left! Renew soon.`,
      daysLeft: daysLeft
    });
  } else {
    res.json({
      needsRenewal: false,
      showReminder: false,
      daysLeft: daysLeft
    });
  }
});

// ============================================
// ENDPOINT: Check token balance
// ============================================
app.post('/api/balance', (req, res) => {
  const { email, tokenBalance } = req.body;
  
  if (!users[email]) {
    res.json({
      status: 'no_subscription',
      message: 'No active subscription'
    });
    return;
  }
  
  const user = users[email];
  const expiryDate = new Date(user.expiryDate);
  const now = new Date();
  
  // Check if expired
  if (now > expiryDate) {
    res.json({
      status: 'expired',
      message: '30 days expired! Buy tokens again.',
      showPaymentLink: true
    });
    return;
  }
  
  // Check if tokens low
  if (tokenBalance < 100) {
    res.json({
      status: 'low_tokens',
      message: `Only ${tokenBalance} tokens left! Buy more?`,
      showPaymentLink: true
    });
    return;
  }
  
  // All good!
  res.json({
    status: 'active',
    balance: tokenBalance,
    expiryDate: user.expiryDate
  });
});

// ============================================
// ENDPOINT: Manual activation (for testing)
// ============================================
app.post('/api/manual-activate', (req, res) => {
  const { email, tokens } = req.body;
  
  const code = generateActivationCode(email, tokens || 2000);
  
  res.json({
    success: true,
    activationCode: code,
    message: `Use this code in extension: ${code}`
  });
});

// ============================================
// ENDPOINT: Get all payments (admin)
// ============================================
app.get('/api/admin/payments', (req, res) => {
  res.json({
    total: payments.length,
    payments: payments
  });
});

// ============================================
// START SERVER
// ============================================
app.listen(PORT, () => {
  console.log(`
╔════════════════════════════════════════╗
║  🍼 BABY PAYMENT SERVER RUNNING!      ║
╚════════════════════════════════════════╝

Server: http://localhost:${PORT}
PayPal Webhook: http://localhost:${PORT}/webhook/paypal

📋 Endpoints:
- POST /webhook/paypal      → PayPal sends payment notification
- POST /api/activate        → Extension activates tokens
- POST /api/check-expiry    → Check if renewal needed
- POST /api/balance         → Check token status
- POST /api/manual-activate → Generate code manually
- GET  /api/admin/payments  → View all payments

✅ Ready to receive payments!
  `);
});
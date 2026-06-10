import redis from 'redis';

const redisClient = redis.createClient({ url: 'redis://redis:6379' });
await redisClient.connect();

console.log('📧 Notification service started');

// Subscribe to booking events
await redisClient.subscribe('booking_created', (message) => {
  const booking = JSON.parse(message);
  
  console.log('\n🔔 NEW BOOKING NOTIFICATION');
  console.log('=' .repeat(50));
  console.log(`📝 Booking ID: ${booking.bookingId}`);
  console.log(`🏠 Property: ${booking.propertyName}`);
  console.log(`👤 Guest: ${booking.userName} (${booking.userEmail})`);
  console.log(`📅 Check-in: ${booking.checkIn}`);
  console.log(`📅 Check-out: ${booking.checkOut}`);
  console.log(`💰 Total: $${booking.totalPrice}`);
  console.log('=' .repeat(50));
  
  // In real app, send email here
  console.log(`📧 Email sent to ${booking.userEmail}: Booking confirmed!`);
  console.log(`📱 SMS sent to host: New booking received!\n`);
});

// Simulate email sending
console.log('✅ Ready to receive booking notifications');
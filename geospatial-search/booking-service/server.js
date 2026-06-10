import express from 'express';
import pg from 'pg';
import redis from 'redis';
import axios from 'axios';

const app = express();
app.use(express.json());

const pool = new pg.Pool({
  host: 'postgres-booking',
  port: 5432,
  user: 'postgres',
  password: 'password123',
  database: 'booking_db'
});

const redisClient = redis.createClient({ url: 'redis://redis:6379' });
await redisClient.connect();

// Create bookings table
await pool.query(`
  CREATE TABLE IF NOT EXISTS bookings (
    id SERIAL PRIMARY KEY,
    property_id INT,
    user_name VARCHAR(255),
    user_email VARCHAR(255),
    check_in DATE,
    check_out DATE,
    total_price DECIMAL(10,2),
    status VARCHAR(50),
    created_at TIMESTAMP DEFAULT NOW()
  )
`);

// Create booking
app.post('/bookings', async (req, res) => {
  const { property_id, user_name, user_email, check_in, check_out } = req.body;
  
  try {
    // Get property details
    const propertyResponse = await axios.get(`http://property-service:3001/properties/${property_id}`);
    const property = propertyResponse.data;
    
    // Calculate nights
    const nights = Math.ceil((new Date(check_out) - new Date(check_in)) / (1000 * 60 * 60 * 24));
    const total_price = property.price_per_night * nights;
    
    // Create booking
    const result = await pool.query(
      `INSERT INTO bookings (property_id, user_name, user_email, check_in, check_out, total_price, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [property_id, user_name, user_email, check_in, check_out, total_price, 'CONFIRMED']
    );
    
    // Clear property cache
    await redisClient.del(`property:${property_id}`);
    
    // Publish event for notification
    await redisClient.publish('booking_created', JSON.stringify({
      bookingId: result.rows[0].id,
      propertyName: property.name,
      userName: user_name,
      userEmail: user_email,
      checkIn: check_in,
      checkOut: check_out,
      totalPrice: total_price
    }));
    
    res.status(201).json({
      booking: result.rows[0],
      property: property.name,
      nights,
      total_price
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get bookings by email
app.get('/bookings', async (req, res) => {
  const { email } = req.query;
  
  if (!email) {
    return res.status(400).json({ error: 'Email required' });
  }
  
  const cacheKey = `bookings:${email}`;
  const cached = await redisClient.get(cacheKey);
  
  if (cached) {
    return res.json(JSON.parse(cached));
  }
  
  const result = await pool.query(
    `SELECT b.*, p.name as property_name, p.city 
     FROM bookings b
     JOIN properties p ON b.property_id = p.id
     WHERE b.user_email = $1
     ORDER BY b.check_in DESC`,
    [email]
  );
  
  await redisClient.setEx(cacheKey, 300, JSON.stringify(result.rows));
  res.json(result.rows);
});

app.listen(3003, () => {
  console.log('📅 Booking service running on port 3003');
});
import express from 'express';
import pg from 'pg';
import redis from 'redis';
import crypto from 'crypto';

const app = express();
app.use(express.json());

const pool = new pg.Pool({
  host: 'postgres-property',
  port: 5432,
  user: 'postgres',
  password: 'password123',
  database: 'property_db'
});

const redisClient = redis.createClient({ url: 'redis://redis:6379' });
await redisClient.connect();

// Search nearby properties
app.get('/search/nearby', async (req, res) => {
  const { lat, lng, radius_km = 10, min_price, max_price, bedrooms, max_guests } = req.query;
  
  if (!lat || !lng) {
    return res.status(400).json({ error: 'Latitude and longitude required' });
  }
  
  // Create cache key based on search parameters
  const cacheKey = crypto.createHash('md5')
    .update(`${lat},${lng},${radius_km},${min_price || ''},${max_price || ''},${bedrooms || ''},${max_guests || ''}`)
    .digest('hex');
  
  // Check cache
  const cached = await redisClient.get(`search:${cacheKey}`);
  if (cached) {
    console.log('✅ Cache hit for search');
    return res.json(JSON.parse(cached));
  }
  
  console.log('💾 Cache miss - querying database');
  
  // Build query
  let query = `
    SELECT 
      id, name, description, price_per_night,
      ST_Y(location::geometry) as lat,
      ST_X(location::geometry) as lng,
      address, city, country,
      bedrooms, bathrooms, max_guests,
      ST_Distance(location, ST_SetSRID(ST_MakePoint($1, $2), 4326)) / 1000 as distance_km
    FROM properties
    WHERE ST_DWithin(
      location,
      ST_SetSRID(ST_MakePoint($1, $2), 4326),
      $3 * 1000
    )
    AND available = true
  `;
  
  const params = [lng, lat, radius_km];
  let paramIndex = 4;
  
  if (min_price) {
    query += ` AND price_per_night >= $${paramIndex++}`;
    params.push(min_price);
  }
  
  if (max_price) {
    query += ` AND price_per_night <= $${paramIndex++}`;
    params.push(max_price);
  }
  
  if (bedrooms) {
    query += ` AND bedrooms >= $${paramIndex++}`;
    params.push(bedrooms);
  }
  
  if (max_guests) {
    query += ` AND max_guests >= $${paramIndex++}`;
    params.push(max_guests);
  }
  
  query += ` ORDER BY distance_km LIMIT 50`;
  
  try {
    const result = await pool.query(query, params);
    
    const response = {
      center: { lat: parseFloat(lat), lng: parseFloat(lng) },
      radius_km: parseFloat(radius_km),
      total: result.rows.length,
      properties: result.rows
    };
    
    // Cache for 5 minutes
    await redisClient.setEx(`search:${cacheKey}`, 300, JSON.stringify(response));
    
    res.json(response);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Search by city
app.get('/search/city/:city', async (req, res) => {
  const { city } = req.params;
  const cacheKey = `city:${city.toLowerCase()}`;
  
  const cached = await redisClient.get(cacheKey);
  if (cached) {
    return res.json(JSON.parse(cached));
  }
  
  const result = await pool.query(
    `SELECT id, name, price_per_night, ST_Y(location::geometry) as lat, ST_X(location::geometry) as lng, 
            city, country, bedrooms, max_guests
     FROM properties 
     WHERE LOWER(city) = LOWER($1)
     ORDER BY price_per_night`,
    [city]
  );
  
  const response = {
    city,
    total: result.rows.length,
    properties: result.rows
  };
  
  await redisClient.setEx(cacheKey, 3600, JSON.stringify(response));
  res.json(response);
});

// Get popular locations (based on search cache)
app.get('/search/popular', async (req, res) => {
  const popularCities = ['New York', 'Los Angeles', 'San Francisco', 'Denver'];
  
  const promises = popularCities.map(async (city) => {
    const result = await pool.query(
      'SELECT COUNT(*) FROM properties WHERE LOWER(city) = LOWER($1)',
      [city]
    );
    return { city, count: parseInt(result.rows[0].count) };
  });
  
  const cities = await Promise.all(promises);
  res.json(cities.filter(c => c.count > 0));
});

app.listen(3002, () => {
  console.log('🔍 Search service running on port 3002');
});
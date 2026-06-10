import express from 'express';
import pg from 'pg';
import redis from 'redis';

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

// Enable PostGIS for geospatial queries
await pool.query(`
  CREATE EXTENSION IF NOT EXISTS postgis;
  
  CREATE TABLE IF NOT EXISTS properties (
    id SERIAL PRIMARY KEY,
    name VARCHAR(255),
    description TEXT,
    price_per_night DECIMAL(10,2),
    location GEOGRAPHY(POINT, 4326),
    address VARCHAR(255),
    city VARCHAR(100),
    country VARCHAR(100),
    bedrooms INT,
    bathrooms INT,
    max_guests INT,
    available BOOLEAN DEFAULT true,
    created_at TIMESTAMP DEFAULT NOW()
  );
  
  CREATE INDEX IF NOT EXISTS properties_location_idx 
  ON properties USING GIST (location);
`);

// Sample properties
const sampleProperties = [
  {
    name: "Cozy Downtown Apartment",
    description: "Beautiful apartment in city center",
    price_per_night: 120,
    lat: 40.7128, lng: -74.0060,
    address: "123 Main St", city: "New York", country: "USA",
    bedrooms: 2, bathrooms: 1, max_guests: 4
  },
  {
    name: "Beachfront Villa",
    description: "Luxury villa with ocean view",
    price_per_night: 350,
    lat: 34.0195, lng: -118.4912,
    address: "456 Beach Rd", city: "Los Angeles", country: "USA",
    bedrooms: 4, bathrooms: 3, max_guests: 8
  },
  {
    name: "Mountain Cabin",
    description: "Cozy cabin in the woods",
    price_per_night: 85,
    lat: 39.7392, lng: -104.9903,
    address: "789 Forest Ln", city: "Denver", country: "USA",
    bedrooms: 1, bathrooms: 1, max_guests: 2
  },
  {
    name: "Luxury Penthouse",
    description: "Stunning views of the city",
    price_per_night: 450,
    lat: 40.7128, lng: -74.0060,
    address: "100 High St", city: "New York", country: "USA",
    bedrooms: 3, bathrooms: 2, max_guests: 6
  },
  {
    name: "Modern Studio",
    description: "Perfect for business travelers",
    price_per_night: 95,
    lat: 37.7749, lng: -122.4194,
    address: "321 Market St", city: "San Francisco", country: "USA",
    bedrooms: 1, bathrooms: 1, max_guests: 2
  }
];

// Insert sample data if empty
const count = await pool.query('SELECT COUNT(*) FROM properties');
if (parseInt(count.rows[0].count) === 0) {
  for (const prop of sampleProperties) {
    await pool.query(
      `INSERT INTO properties (name, description, price_per_night, location, address, city, country, bedrooms, bathrooms, max_guests)
       VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($4, $5), 4326), $6, $7, $8, $9, $10, $11)`,
      [prop.name, prop.description, prop.price_per_night, prop.lng, prop.lat, 
       prop.address, prop.city, prop.country, prop.bedrooms, prop.bathrooms, prop.max_guests]
    );
  }
  console.log('✅ Sample properties inserted');
}

// Create new property
app.post('/properties', async (req, res) => {
  const { name, description, price_per_night, lat, lng, address, city, country, bedrooms, bathrooms, max_guests } = req.body;
  
  try {
    const result = await pool.query(
      `INSERT INTO properties (name, description, price_per_night, location, address, city, country, bedrooms, bathrooms, max_guests)
       VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($4, $5), 4326), $6, $7, $8, $9, $10, $11)
       RETURNING *`,
      [name, description, price_per_night, lng, lat, address, city, country, bedrooms, bathrooms, max_guests]
    );
    
    // Clear search cache
    await redisClient.del('nearby_searches');
    
    res.status(201).json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get property by ID
app.get('/properties/:id', async (req, res) => {
  const cacheKey = `property:${req.params.id}`;
  const cached = await redisClient.get(cacheKey);
  
  if (cached) {
    return res.json(JSON.parse(cached));
  }
  
  const result = await pool.query(
    'SELECT id, name, description, price_per_night, ST_Y(location::geometry) as lat, ST_X(location::geometry) as lng, address, city, country, bedrooms, bathrooms, max_guests, available FROM properties WHERE id = $1',
    [req.params.id]
  );
  
  if (result.rows.length === 0) {
    return res.status(404).json({ error: 'Property not found' });
  }
  
  await redisClient.setEx(cacheKey, 3600, JSON.stringify(result.rows[0]));
  res.json(result.rows[0]);
});

// Get all properties (with pagination)
app.get('/properties', async (req, res) => {
  const page = req.query.page || 1;
  const limit = req.query.limit || 10;
  const offset = (page - 1) * limit;
  
  const result = await pool.query(
    `SELECT id, name, price_per_night, ST_Y(location::geometry) as lat, ST_X(location::geometry) as lng, city, bedrooms, max_guests 
     FROM properties 
     LIMIT $1 OFFSET $2`,
    [limit, offset]
  );
  
  res.json({
    page: parseInt(page),
    limit: parseInt(limit),
    total: result.rowCount,
    properties: result.rows
  });
});

app.listen(3001, () => {
  console.log('🏠 Property service running on port 3001');
});
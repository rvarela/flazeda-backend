import express from 'express';
import cors from 'cors';
import { neon } from '@neondatabase/serverless';
import dotenv from 'dotenv';

// Load environment variables
dotenv.config();

const app = express();
const port = process.env.PORT || 3001;
const sql = neon(process.env.DATABASE_URL);

// Middleware
app.use(cors());
app.use(express.json());

// Test route to make sure server is working
app.get('/', (req, res) => {
  res.json({ message: 'Flazeda backend is running!' });
});

// Initialize database tables
async function initDatabase() {
  try {
    console.log('Creating database tables...');
    
    // Create categories table
    await sql`
      CREATE TABLE IF NOT EXISTS categories (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) UNIQUE NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `;
    
    // Create flashcards table
    await sql`
      CREATE TABLE IF NOT EXISTS flashcards (
        id SERIAL PRIMARY KEY,
        category_id INTEGER REFERENCES categories(id) ON DELETE CASCADE,
        question TEXT NOT NULL,
        answer TEXT NOT NULL,
        question_alignment VARCHAR(10) DEFAULT 'center',
        answer_alignment VARCHAR(10) DEFAULT 'center',
        learned BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `;
    
    console.log('✅ Database tables created successfully!');
  } catch (error) {
    console.error('❌ Database initialization error:', error);
  }
}

// Get all flashcards organized by category
app.get('/api/flashcards', async (req, res) => {
  try {
    console.log('📖 Getting all flashcards...');
    
    const categories = await sql`
      SELECT c.id, c.name, 
             json_agg(
               json_build_object(
                 'id', f.id,
                 'question', f.question,
                 'answer', f.answer,
                 'questionAlignment', f.question_alignment,
                 'answerAlignment', f.answer_alignment,
                 'learned', f.learned
               ) ORDER BY f.created_at
             ) FILTER (WHERE f.id IS NOT NULL) as cards
      FROM categories c
      LEFT JOIN flashcards f ON c.id = f.category_id
      GROUP BY c.id, c.name
      ORDER BY c.created_at
    `;
    
    // Convert to the format your frontend expects
    const result = {};
    categories.forEach(cat => {
      result[cat.name] = cat.cards || [];
    });
    
    console.log(`✅ Found ${categories.length} categories`);
    res.json(result);
  } catch (error) {
    console.error('❌ Error getting flashcards:', error);
    res.status(500).json({ error: error.message });
  }
});

// Create a new category
app.post('/api/categories', async (req, res) => {
  try {
    const { name } = req.body;
    console.log(`➕ Creating category: ${name}`);
    
    const result = await sql`
      INSERT INTO categories (name) 
      VALUES (${name}) 
      RETURNING id, name
    `;
    
    console.log(`✅ Category created: ${name}`);
    res.json(result[0]);
  } catch (error) {
    console.error('❌ Error creating category:', error);
    res.status(500).json({ error: error.message });
  }
});

// Delete a category and all its cards
app.delete('/api/categories/:name', async (req, res) => {
  try {
    const { name } = req.params;
    console.log(`🗑️ Deleting category: ${name}`);
    
    await sql`DELETE FROM categories WHERE name = ${name}`;
    
    console.log(`✅ Category deleted: ${name}`);
    res.json({ success: true });
  } catch (error) {
    console.error('❌ Error deleting category:', error);
    res.status(500).json({ error: error.message });
  }
});

// Add a new flashcard to a category
app.post('/api/categories/:categoryName/cards', async (req, res) => {
  try {
    const { categoryName } = req.params;
    const { question, answer, questionAlignment = 'center', answerAlignment = 'center' } = req.body;
    
    console.log(`➕ Adding card to category: ${categoryName}`);
    
    // Get or create category
    let category = await sql`SELECT id FROM categories WHERE name = ${categoryName}`;
    if (category.length === 0) {
      console.log(`📁 Creating new category: ${categoryName}`);
      category = await sql`
        INSERT INTO categories (name) 
        VALUES (${categoryName}) 
        RETURNING id
      `;
    }
    
    const result = await sql`
      INSERT INTO flashcards (category_id, question, answer, question_alignment, answer_alignment)
      VALUES (${category[0].id}, ${question}, ${answer}, ${questionAlignment}, ${answerAlignment})
      RETURNING id, question, answer, question_alignment as "questionAlignment", 
                answer_alignment as "answerAlignment", learned
    `;
    
    console.log(`✅ Card added to ${categoryName}`);
    res.json(result[0]);
  } catch (error) {
    console.error('❌ Error adding card:', error);
    res.status(500).json({ error: error.message });
  }
});

// Update a flashcard
app.put('/api/cards/:cardId', async (req, res) => {
  try {
    const { cardId } = req.params;
    const { question, answer, questionAlignment, answerAlignment, learned } = req.body;
    
    console.log(`✏️ Updating card: ${cardId}`);
    
    const result = await sql`
      UPDATE flashcards 
      SET question = ${question}, 
          answer = ${answer}, 
          question_alignment = ${questionAlignment}, 
          answer_alignment = ${answerAlignment}, 
          learned = ${learned},
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ${cardId}
      RETURNING id, question, answer, question_alignment as "questionAlignment", 
                answer_alignment as "answerAlignment", learned
    `;
    
    console.log(`✅ Card updated: ${cardId}`);
    res.json(result[0]);
  } catch (error) {
    console.error('❌ Error updating card:', error);
    res.status(500).json({ error: error.message });
  }
});

// Delete a flashcard
app.delete('/api/cards/:cardId', async (req, res) => {
  try {
    const { cardId } = req.params;
    console.log(`🗑️ Deleting card: ${cardId}`);
    
    await sql`DELETE FROM flashcards WHERE id = ${cardId}`;
    
    console.log(`✅ Card deleted: ${cardId}`);
    res.json({ success: true });
  } catch (error) {
    console.error('❌ Error deleting card:', error);
    res.status(500).json({ error: error.message });
  }
});

// Special route to migrate your existing localStorage data
app.post('/api/migrate', async (req, res) => {
  try {
    const { flashcards } = req.body;
    console.log('🚚 Starting data migration...');
    
    for (const [categoryName, cards] of Object.entries(flashcards)) {
      console.log(`📁 Migrating category: ${categoryName} (${cards.length} cards)`);
      
      // Create category
      let category = await sql`
        INSERT INTO categories (name) 
        VALUES (${categoryName}) 
        ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
        RETURNING id
      `;
      
      // Add cards
      for (const card of cards) {
        await sql`
          INSERT INTO flashcards (category_id, question, answer, question_alignment, answer_alignment, learned)
          VALUES (${category[0].id}, ${card.question}, ${card.answer}, 
                  ${card.questionAlignment || 'center'}, ${card.answerAlignment || 'center'}, 
                  ${card.learned || false})
        `;
      }
    }
    
    console.log('✅ Migration completed successfully!');
    res.json({ success: true, message: 'Data migrated successfully' });
  } catch (error) {
    console.error('❌ Migration failed:', error);
    res.status(500).json({ error: error.message });
  }
});

// Start the server
app.listen(port, async () => {
  console.log('🚀 Starting Flazeda backend server...');
  console.log(`📡 Server running on http://localhost:${port}`);
  console.log('🔗 Testing database connection...');
  
  await initDatabase();
  
  console.log('✅ Backend is ready!');
  console.log(`🌐 Visit http://localhost:${port} to test`);
});

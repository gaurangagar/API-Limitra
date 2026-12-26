const dotenv = require("dotenv");
const http = require("http");
const jwt = require("jsonwebtoken");
const { Server } = require("socket.io");

// Load environment variables before importing application configuration.
dotenv.config();

if (!process.env.JWT_SECRET) {
  console.error("Missing required environment variable: JWT_SECRET");
  process.exit(1);
}

// Import the Express application and external service connections.
const app = require("./app");
const connectDB = require("./config/db");
const { getMongoStatus } = require("./config/db");
const User = require("./models/user.model");
const { UserStore } = require("./services/memoryStore.service");
const { getClient } = require("./services/redisClient.service");

// Read the server port from environment variables.
const PORT = parseInt(process.env.PORT, 10) || 5000;

// Create the HTTP server using the Express application.
const server = http.createServer(app);

// Attach Socket.IO to the HTTP server for real-time communication.
const io = new Server(server, {
  cors: {
    origin: process.env.FRONTEND_URL || "http://localhost:5173",
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    credentials: true,
  },
});

// Make the Socket.IO instance accessible throughout the Express application.
app.set("io", io);

// Authenticate Socket.IO connections and restrict access to admins.
io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) {
      return next(new Error("Authentication required"));
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    let user;
    if (getMongoStatus()) {
      user = await User.findById(decoded.id);
    } else {
      user = await UserStore.findById(decoded.id);
    }

    if (!user) {
      return next(new Error("User not found"));
    }

    if (user.role !== "admin") {
      return next(new Error("Insufficient permissions"));
    }

    socket.user = user;
    next();
  } catch (err) {
    if (err.name === "TokenExpiredError") {
      return next(new Error("Token expired"));
    }
    return next(new Error("Invalid token"));
  }
});

// Handle new dashboard client connections and their disconnections.
io.on("connection", (socket) => {
  console.log(`Client connected: ${socket.id}`);

  socket.on("disconnect", () => {
    console.log(`Client disconnected: ${socket.id}`);
  });
});

// Connect external services before accepting incoming HTTP requests.
async function startServer() {
  await connectDB();

  // Initialize the Redis connection.
  await getClient();

  // Start accepting HTTP and Socket.IO connections.
  server.listen(PORT, () => {
    console.log("------------------------------------------");
    console.log("          api-limitra API Server");
    console.log("------------------------------------------");
    console.log(`Port:       ${PORT}`);
    console.log(`Environment: ${process.env.NODE_ENV || "development"}`);
    console.log(`Algorithm:   ${process.env.ALGORITHM || "sliding-window"}`);
    console.log(
      `Dashboard:   ${process.env.FRONTEND_URL || "http://localhost:5173"}`,
    );
    console.log("------------------------------------------");
  });
}

// Handle startup failures without leaving the application partially running.
startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});

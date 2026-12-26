const { register, login, getMe } = require("../controllers/auth.controller");
const express = require("express");
const { rateLimit } = require("express-rate-limit");
const { authenticate } = require("../middlewares/auth.middleware");

const usersRouter = express.Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    data: null,
    error: "Too many authentication attempts. Please try again later.",
  },
});

usersRouter.post("/register", authLimiter, register);
usersRouter.post("/login", authLimiter, login);
usersRouter.get("/me", authenticate, getMe);

module.exports = usersRouter;

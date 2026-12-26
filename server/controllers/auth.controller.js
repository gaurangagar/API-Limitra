const jwt = require("jsonwebtoken");
const { getMongoStatus } = require("../config/db");
const User = require("../models/user.model");
const { UserStore } = require("../services/memoryStore.service");

async function register(req, res) {
  try {
    const { username, email, password } = req.body;

    if (!username || !email || !password) {
      return res.status(400).json({
        success: false,
        data: null,
        error: "username, email, and password are required",
      });
    }

    if (
      typeof username !== "string" ||
      typeof email !== "string" ||
      typeof password !== "string"
    ) {
      return res.status(400).json({
        success: false,
        data: null,
        error: "username, email, and password must be strings",
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        success: false,
        data: null,
        error: "Password must be at least 6 characters",
      });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const role =
      process.env.ADMIN_EMAIL &&
        normalizedEmail === process.env.ADMIN_EMAIL.toLowerCase().trim()
        ? "admin"
        : "viewer";

    let user;

    if (getMongoStatus()) {
      const existingUser = await User.findOne({
        $or: [{ email: normalizedEmail }, { username }],
      });
      if (existingUser) {
        return res.status(409).json({
          success: false,
          data: null,
          error: "User with that email or username already exists",
        });
      }
      user = await User.create({
        username,
        email: normalizedEmail,
        password,
        role,
      });
    } else {
      const existing = await UserStore.findOne({
        $or: [{ email: normalizedEmail }, { username }],
      });
      if (existing) {
        return res.status(409).json({
          success: false,
          data: null,
          error: "User with that email or username already exists",
        });
      }
      user = await UserStore.create({
        username,
        email: normalizedEmail,
        password,
        role,
      });
    }

    const token = jwt.sign(
      { id: user._id, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: "24h" },
    );

    res.status(201).json({
      success: true,
      data: {
        token,
        user: {
          id: user._id,
          username: user.username,
          email: user.email,
          role: user.role,
        },
      },
      error: null,
    });
  } catch (err) {
    console.error("Register error:", err);
    res
      .status(500)
      .json({ success: false, data: null, error: "Registration failed" });
  }
}

async function login(req, res) {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        data: null,
        error: "email and password are required",
      });
    }

    if (typeof email !== "string" || typeof password !== "string") {
      return res.status(400).json({
        success: false,
        data: null,
        error: "email and password must be strings",
      });
    }

    const normalizedEmail = email.toLowerCase().trim();

    let user;

    if (getMongoStatus()) {
      user = await User.findOne({ email: normalizedEmail }).select("+password");
    } else {
      user = await UserStore.findOne({ email: normalizedEmail });
    }

    if (!user || !(await user.comparePassword(password))) {
      return res
        .status(401)
        .json({ success: false, data: null, error: "Invalid credentials" });
    }

    const token = jwt.sign(
      { id: user._id, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: "24h" },
    );

    res.json({
      success: true,
      data: {
        token,
        user: {
          id: user._id,
          username: user.username,
          email: user.email,
          role: user.role,
        },
      },
      error: null,
    });
  } catch (err) {
    console.error("Login error:", err);
    res.status(500).json({ success: false, data: null, error: "Login failed" });
  }
}

async function getMe(req, res) {
  res.json({
    success: true,
    data: {
      id: req.user._id,
      username: req.user.username,
      email: req.user.email,
      role: req.user.role,
    },
    error: null,
  });
}

module.exports = {
  register,
  login,
  getMe,
};

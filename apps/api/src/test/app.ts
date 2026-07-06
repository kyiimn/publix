import express from "express";
import cors from "cors";

const app = express();
app.use(cors());
app.use(express.json());

app.get("/ping", (_req, res) => {
  res.status(200).send("pong");
});

export const createTestApp = (): express.Application => app;
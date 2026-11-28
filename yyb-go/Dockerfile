FROM golang:1.23 AS builder
WORKDIR /app
COPY . .
RUN go mod download && CGO_ENABLED=1 go build -o yyb-go ./cmd/yyb-go

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y ca-certificates wget && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=builder /app/yyb-go .
COPY --from=builder /app/resource ./resource
EXPOSE 8000
CMD ["./yyb-go","-host","0.0.0.0","-port","8000"]

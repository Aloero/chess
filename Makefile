CC ?= gcc
CFLAGS ?= -O3 -std=c11 -Wall -Wextra -pedantic

all: chess

chess: chess.c
	$(CC) $(CFLAGS) chess.c -o chess

clean:
	rm -f chess

"""python -m unittest discover -s skill/tests -t .   （在仓库根运行）"""
import os

# 网关地址只认启动环境，没有默认值。测试一律指向一个不存在的地址，不会碰到真网关。
os.environ['MOPASS_BASE_URL'] = 'https://gateway.example'
